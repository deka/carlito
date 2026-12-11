import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { IPC } from '@shared/ipc';
import { isBinaryPreviewPath, isPdfPath } from '@shared/image-types';
import { isBinaryContent } from './binary-content';
import { readImageDataUrl } from './image-data-url';
import { languageIdFromPath } from '@shared/language-registry';
import {
  assertSafeChildName,
  isPathInsideOrEqual,
  operationResult,
  uniqueCopyDestination,
} from './file-operations';
import { rememberWorkspace } from '../config/app-state';
import type { WorkspaceFs } from '../remote/workspace-fs';
import { getGitStatusContext } from './git-status';
import { gitRunnerFor } from './git-handlers';
import { replaceInFile, searchWorkspace } from './workspace-search';
import {
  authorizeWindowPath,
  authorizeWorkspacePath,
  ensureWorkspaceWatcher,
  isRemoteWindow,
  notAvailableRemotelyMessage,
  openWindowWorkspace,
  registerAllowedFile,
  remoteConnectionFor,
  watchWorkspaceDirectory,
  windowFromEvent,
  workspaceFolderResult,
  workspaceFsFor,
  workspaceRootFor,
} from './workspace-state';
import { connectPendingRemote } from './remote-handlers';
import { listTree } from './workspace-tree';
import type {
  FileCopyRequest,
  FileCreateRequest,
  FileDeleteRequest,
  FileMoveRequest,
  FileRenameRequest,
  OpenFileResult,
  ReadFileRequest,
  ReadFileResult,
  ReadPdfResult,
  SaveAsDialogRequest,
  SaveFileRequest,
  WorkspaceReplaceFileResult,
  WorkspaceReplaceRequest,
  WorkspaceReplaceResult,
  WorkspaceSearchRequest,
} from '@shared/file-types';

export { registerWindowWorkspace } from './workspace-state';

const maxPdfFileSize = 200 * 1024 * 1024;

async function readPdfBytes(fs: WorkspaceFs, path: string): Promise<Uint8Array> {
  if (!isPdfPath(path)) throw new Error('Not a PDF file');
  try {
    return await fs.readFile(path, maxPdfFileSize);
  } catch (error) {
    if (error instanceof Error && error.message === 'The file is too large.') {
      throw new Error('PDF exceeds the 200 MiB size limit');
    }
    throw error;
  }
}

async function readTextFile(fs: WorkspaceFs, path: string): Promise<ReadFileResult> {
  const bytes = await fs.readFile(path);
  return isBinaryContent(bytes) ? { content: '', binary: true } : { content: bytes.toString('utf8') };
}

/** Native file dialogs browse this machine: not the folder of a remote window. */
function assertLocalWindow(win: BrowserWindow): void {
  if (isRemoteWindow(win)) throw new Error(notAvailableRemotelyMessage);
}

/** Authorizes `path` for the window and returns it with the disk it lives on. */
async function workspacePath(
  win: BrowserWindow,
  path: string,
  options?: { allowMissing?: boolean },
): Promise<{ fs: WorkspaceFs; path: string }> {
  return { fs: workspaceFsFor(win), path: await authorizeWorkspacePath(win, path, options) };
}

export function registerFileHandlers(): void {
  ipcMain.handle(IPC.fileOpenDialog, async (event): Promise<OpenFileResult | null> => {
    const win = windowFromEvent(event);
    assertLocalWindow(win);
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'] });
    if (result.canceled || result.filePaths.length === 0) return null;
    const path = result.filePaths[0]!;
    // Images and PDFs are previewed from their bytes; never decode them as text.
    const file = isBinaryPreviewPath(path) ? { content: '' } : await readTextFile(workspaceFsFor(win), path);
    await registerAllowedFile(win, path);
    return {
      uri: pathToFileURL(path).toString(),
      path,
      languageId: languageIdFromPath(path),
      ...file,
    };
  });

  ipcMain.handle(IPC.fileRead, async (event, { path }: ReadFileRequest) => {
    const win = windowFromEvent(event);
    const { fs, path: authorizedPath } = await workspacePath(win, path);
    const file = await readTextFile(fs, authorizedPath);
    // Detect external edits of open files even when their folder is collapsed.
    watchWorkspaceDirectory(win, dirname(authorizedPath));
    return file;
  });

  ipcMain.handle(IPC.fileReadDataUrl, async (event, { path }: ReadFileRequest) => {
    const win = windowFromEvent(event);
    const { fs, path: authorizedPath } = await workspacePath(win, path);
    const dataUrl = await readImageDataUrl(fs, authorizedPath);
    // Refresh image previews when the file changes on disk.
    watchWorkspaceDirectory(win, dirname(authorizedPath));
    return { dataUrl };
  });

  ipcMain.handle(IPC.fileReadPdf, async (event, { path }: ReadFileRequest): Promise<ReadPdfResult> => {
    const win = windowFromEvent(event);
    const { fs, path: authorizedPath } = await workspacePath(win, path);
    const bytes = await readPdfBytes(fs, authorizedPath);
    // Refresh PDF previews when the file changes on disk.
    watchWorkspaceDirectory(win, dirname(authorizedPath));
    return { bytes };
  });

  ipcMain.handle(IPC.fileSave, async (event, { path, content }: SaveFileRequest) => {
    const { fs, path: authorizedPath } = await workspacePath(windowFromEvent(event), path);
    await fs.writeFile(authorizedPath, content);
    return { ok: true };
  });

  ipcMain.handle(IPC.fileSaveAsDialog, async (event, request: SaveAsDialogRequest) => {
    const win = windowFromEvent(event);
    assertLocalWindow(win);
    const result = await dialog.showSaveDialog(win, {
      defaultPath: request.suggestedName ?? 'untitled.txt',
    });
    if (result.canceled || !result.filePath) return null;
    await writeFile(result.filePath, request.content, 'utf8');
    await registerAllowedFile(win, result.filePath);
    return {
      path: result.filePath,
      uri: pathToFileURL(result.filePath).toString(),
      languageId: languageIdFromPath(result.filePath),
    };
  });

  ipcMain.handle(IPC.fileCreate, async (event, { parentPath, name }: FileCreateRequest) => {
    assertSafeChildName(name);
    const win = windowFromEvent(event);
    const { fs, path: authorizedParent } = await workspacePath(win, parentPath);
    const path = await authorizeWorkspacePath(win, join(authorizedParent, name), {
      allowMissing: true,
    });
    await fs.createFile(path);
    return operationResult(path);
  });

  ipcMain.handle(
    IPC.fileCreateDirectory,
    async (event, { parentPath, name }: FileCreateRequest) => {
      assertSafeChildName(name);
      const win = windowFromEvent(event);
      const { fs, path: authorizedParent } = await workspacePath(win, parentPath);
      const path = await authorizeWorkspacePath(win, join(authorizedParent, name), {
        allowMissing: true,
      });
      await fs.mkdir(path);
      return operationResult(path);
    },
  );

  ipcMain.handle(IPC.fileDelete, async (event, { path }: FileDeleteRequest) => {
    const win = windowFromEvent(event);
    const { fs, path: authorizedPath } = await workspacePath(win, path);
    await authorizeWorkspacePath(win, dirname(authorizedPath));
    await fs.remove(authorizedPath);
    return { ok: true };
  });

  ipcMain.handle(
    IPC.fileCopy,
    async (event, { sourcePath, destinationDirectory }: FileCopyRequest) => {
      const win = windowFromEvent(event);
      const { fs, path: authorizedSource } = await workspacePath(win, sourcePath);
      const authorizedDestination = await authorizeWorkspacePath(win, destinationDirectory);
      if (
        (await fs.kind(authorizedSource)) === 'directory' &&
        isPathInsideOrEqual(authorizedDestination, authorizedSource)
      ) {
        throw new Error('Cannot copy a folder into itself');
      }
      const destinationPath = await authorizeWorkspacePath(
        win,
        await uniqueCopyDestination(fs, authorizedSource, authorizedDestination),
        { allowMissing: true },
      );
      await fs.copy(authorizedSource, destinationPath);
      return operationResult(destinationPath);
    },
  );

  ipcMain.handle(IPC.fileRename, async (event, { path, newName }: FileRenameRequest) => {
    assertSafeChildName(newName);
    const win = windowFromEvent(event);
    const { fs, path: authorizedPath } = await workspacePath(win, path);
    const destinationPath = await authorizeWorkspacePath(win, join(dirname(authorizedPath), newName), {
      allowMissing: true,
    });
    await fs.rename(authorizedPath, destinationPath);
    return operationResult(destinationPath);
  });

  ipcMain.handle(
    IPC.fileMove,
    async (event, { sourcePath, destinationDirectory }: FileMoveRequest) => {
      const win = windowFromEvent(event);
      const { fs, path: authorizedSource } = await workspacePath(win, sourcePath);
      const authorizedDestination = await authorizeWorkspacePath(win, destinationDirectory);
      const root = workspaceRootFor(win);
      if (root && isPathInsideOrEqual(root, authorizedSource)) {
        throw new Error('Cannot move the workspace folder');
      }
      if ((await fs.kind(authorizedDestination)) !== 'directory') {
        throw new Error('Destination is not a folder');
      }
      if (
        (await fs.kind(authorizedSource)) === 'directory' &&
        isPathInsideOrEqual(authorizedDestination, authorizedSource)
      ) {
        throw new Error('Cannot move a folder into itself');
      }
      const destinationPath = await authorizeWorkspacePath(
        win,
        join(authorizedDestination, basename(authorizedSource)),
        { allowMissing: true },
      );
      if (destinationPath === authorizedSource) return operationResult(destinationPath);
      if (await fs.kind(destinationPath)) {
        throw new Error(`“${basename(destinationPath)}” already exists in the destination folder`);
      }
      await fs.rename(authorizedSource, destinationPath);
      return operationResult(destinationPath);
    },
  );

  ipcMain.handle(IPC.fileRevealInFolder, async (event, { path }: { path: string }) => {
    shell.showItemInFolder(await authorizeWindowPath(windowFromEvent(event), path));
    return { ok: true };
  });

  ipcMain.handle(IPC.fileOpenDefault, async (event, { path }: { path: string }) => {
    // shell.openPath resolves to an error message, empty on success.
    const error = await shell.openPath(await authorizeWindowPath(windowFromEvent(event), path));
    return error ? { ok: false as const, error } : { ok: true as const };
  });

  ipcMain.handle(IPC.workspaceOpenFolderDialog, async (event) => {
    const win = windowFromEvent(event);
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (result.canceled || result.filePaths.length === 0) return null;
    return openWindowWorkspace(win, result.filePaths[0]!);
  });

  ipcMain.handle(IPC.workspaceCurrentFolder, async (event) => {
    const win = windowFromEvent(event);
    // A window started with `carlito ssh://host/path` connects now, once its shell is shown.
    const remote = await connectPendingRemote(win);
    if (remote) return remote;
    const rootPath = workspaceRootFor(win);
    ensureWorkspaceWatcher(win, rootPath);
    if (!isRemoteWindow(win)) rememberWorkspace(rootPath);
    return workspaceFolderResult(win);
  });

  ipcMain.handle(
    IPC.workspaceListTree,
    async (
      event,
      {
        rootPath,
        watch: shouldWatch = true,
        recursive = false,
        gitStatus = true,
      }: { rootPath: string; watch?: boolean; recursive?: boolean; gitStatus?: boolean },
    ) => {
      const win = windowFromEvent(event);
      const { fs, path: authorizedRoot } = await workspacePath(win, rootPath);
      const git = gitRunnerFor(win);
      if (shouldWatch) ensureWorkspaceWatcher(win, workspaceRootFor(win));
      // Watch every directory shown in the tree (the watcher is non-recursive).
      if (!recursive) watchWorkspaceDirectory(win, authorizedRoot);
      return {
        children: await listTree(fs, authorizedRoot, {
          recursive,
          gitStatus: gitStatus && git ? await getGitStatusContext(git, authorizedRoot) : undefined,
        }),
      };
    },
  );

  ipcMain.handle(IPC.workspaceSearch, async (event, request: WorkspaceSearchRequest) => {
    const win = windowFromEvent(event);
    const rootPath = await authorizeWorkspacePath(win, workspaceRootFor(win));
    // ripgrep runs where the files are: on the SSH host for a remote window.
    const connection = remoteConnectionFor(win);
    if (isRemoteWindow(win) && !connection) {
      return { matches: [], truncated: false, error: 'Not connected to the remote host yet.' };
    }
    return searchWorkspace(rootPath, request, connection);
  });

  ipcMain.handle(
    IPC.workspaceReplace,
    async (event, request: WorkspaceReplaceRequest): Promise<WorkspaceReplaceResult> => {
      const win = windowFromEvent(event);
      const files: WorkspaceReplaceFileResult[] = [];
      for (const file of request.files) {
        try {
          const authorizedPath = await authorizeWorkspacePath(win, file.path);
          files.push(await replaceInFile(workspaceFsFor(win), authorizedPath, file.edits));
        } catch (error) {
          files.push({
            path: file.path,
            applied: 0,
            skipped: file.edits.length,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { files };
    },
  );
}
