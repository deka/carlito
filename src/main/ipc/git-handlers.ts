import { ipcMain, type BrowserWindow } from 'electron';
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { IPC } from '@shared/ipc';
import type {
  GitActionResult,
  GitBaselineResult,
  GitBranchResult,
  GitCommitRequest,
  GitImageDiffResult,
  GitPathsRequest,
  GitPullResult,
  GitStatusResult,
} from '@shared/file-types';
import {
  gitCommit,
  gitDiscard,
  gitExec,
  gitExecBytes,
  gitExecRaw,
  gitPull,
  gitPush,
  gitStage,
  gitUnstage,
  localGit,
  remoteGit,
  type GitRunner,
} from './git-exec';
import { getGitBranch, getGitStatus } from './git-status';
import { isPathInsideOrEqual } from './file-operations';
import { imageBytesDataUrl, readImageDataUrl } from './image-data-url';
import type { SshConnection } from '../remote/ssh-connection';
import type { WorkspaceFs } from '../remote/workspace-fs';
import {
  authorizeWorkspacePath,
  isRemoteWindow,
  notAvailableRemotelyMessage,
  remoteConnectionFor,
  windowFromEvent,
  workspaceFsFor,
} from './workspace-state';

const remoteRunners = new WeakMap<SshConnection, GitRunner>();

/**
 * Where git runs for this window: this machine, or the window's SSH host.
 * Undefined while a remote window is still connecting, or when the host has
 * no git: the window then behaves as if outside a repository.
 */
export function gitRunnerFor(win: BrowserWindow): GitRunner | undefined {
  if (!isRemoteWindow(win)) return localGit;
  const connection = remoteConnectionFor(win);
  if (!connection?.capabilities.git) return undefined;
  let runner = remoteRunners.get(connection);
  if (!runner) {
    runner = remoteGit(connection);
    remoteRunners.set(connection, runner);
  }
  return runner;
}

const unavailableAction: GitActionResult = { ok: false, output: notAvailableRemotelyMessage };

const maxPathsPerRequest = 10_000;

async function gitRootFor(git: GitRunner, win: BrowserWindow, rootPath: string): Promise<string | undefined> {
  const authorizedRoot = await authorizeWorkspacePath(win, rootPath);
  try {
    return await gitExec(git, ['rev-parse', '--show-toplevel'], authorizedRoot);
  } catch {
    return undefined;
  }
}

/**
 * Authorize every renderer-provided path for this window. The parent directory
 * is resolved rather than the path itself so deleted files (staging a removal)
 * and tracked symlinks (which must not be followed to their target) both work.
 */
async function authorizeRepoPaths(win: BrowserWindow, gitRoot: string, paths: unknown): Promise<string[]> {
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('Expected a non-empty list of paths.');
  if (paths.length > maxPathsPerRequest) {
    throw new Error(`Too many files at once (more than ${maxPathsPerRequest}); stage them by folder instead.`);
  }
  return Promise.all(
    paths.map(async (path: unknown) => {
      if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Expected absolute paths.');
      const normalizedPath = normalize(path);
      const name = basename(normalizedPath);
      if (!name || name === '..' || name === '.git') throw new Error(`Invalid path: ${path}`);
      const parent = await authorizeWorkspacePath(win, dirname(normalizedPath), { allowMissing: true });
      const authorizedPath = join(parent, name);
      if (authorizedPath === gitRoot || !isPathInsideOrEqual(authorizedPath, gitRoot)) {
        throw new Error(`Path is outside the repository: ${path}`);
      }
      return authorizedPath;
    }),
  );
}

async function runOnPaths(
  event: Electron.IpcMainInvokeEvent,
  request: GitPathsRequest,
  run: (git: GitRunner, gitRoot: string, paths: string[]) => Promise<GitActionResult>,
): Promise<GitActionResult> {
  const win = windowFromEvent(event);
  const git = gitRunnerFor(win);
  if (!git) return unavailableAction;
  const gitRoot = await gitRootFor(git, win, request?.rootPath);
  if (!gitRoot) return { ok: false, output: 'This folder is not a git repository.' };
  return run(git, gitRoot, await authorizeRepoPaths(win, gitRoot, request.paths));
}

async function resolveBaselineContent(git: GitRunner, path: string): Promise<GitBaselineResult> {
  const cwd = dirname(path);
  const rootPath = await gitExec(git, ['rev-parse', '--show-toplevel'], cwd);
  const relativePath = relative(rootPath, path);

  try {
    await gitExec(git, ['ls-files', '--error-unmatch', '--', relativePath], rootPath);
  } catch {
    return { isGitRepo: true, tracked: false, rootPath, content: '' };
  }

  try {
    const content = await gitExecRaw(git, ['show', `HEAD:${relativePath}`], rootPath);
    return { isGitRepo: true, tracked: true, rootPath, content };
  } catch (error) {
    return {
      isGitRepo: true,
      tracked: true,
      rootPath,
      content: '',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Both sides of a changed image: the HEAD version and the file on disk. A side
 * is absent when the image is new (not in HEAD) or deleted (not on disk).
 */
async function resolveImageDiff(git: GitRunner, fs: WorkspaceFs, path: string): Promise<GitImageDiffResult> {
  // The image's folder may have been deleted with it: ask git from the closest folder left.
  let cwd = dirname(path);
  while (!(await git.exists(cwd)) && dirname(cwd) !== cwd) cwd = dirname(cwd);
  const rootPath = await gitExec(git, ['rev-parse', '--show-toplevel'], cwd);
  const headObject = `HEAD:${relative(rootPath, path)}`;
  const inHead = await gitExec(git, ['cat-file', '-e', headObject], rootPath).then(
    () => true,
    () => false,
  );
  const [headBytes, modified] = await Promise.all([
    inHead ? gitExecBytes(git, ['show', headObject], rootPath) : undefined,
    git.exists(path).then((exists) => (exists ? readImageDataUrl(fs, path) : undefined)),
  ]);
  return { original: headBytes ? imageBytesDataUrl(path, headBytes) : undefined, modified };
}

export function registerGitHandlers(): void {
  ipcMain.handle(
    IPC.gitStatus,
    async (event, { rootPath }: { rootPath: string }): Promise<GitStatusResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return { isGitRepo: false, files: [] };
      return getGitStatus(git, await authorizeWorkspacePath(win, rootPath));
    },
  );

  ipcMain.handle(
    IPC.gitBranch,
    async (event, { rootPath }: { rootPath: string }): Promise<GitBranchResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return { isGitRepo: false };
      return getGitBranch(git, await authorizeWorkspacePath(win, rootPath));
    },
  );

  ipcMain.handle(
    IPC.gitPull,
    async (event, { rootPath }: { rootPath: string }): Promise<GitPullResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return unavailableAction;
      return gitPull(git, await authorizeWorkspacePath(win, rootPath));
    },
  );

  ipcMain.handle(
    IPC.gitPush,
    async (event, { rootPath }: { rootPath: string }): Promise<GitActionResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return unavailableAction;
      return gitPush(git, await authorizeWorkspacePath(win, rootPath));
    },
  );

  ipcMain.handle(IPC.gitStage, (event, request: GitPathsRequest) => runOnPaths(event, request, gitStage));
  ipcMain.handle(IPC.gitUnstage, (event, request: GitPathsRequest) => runOnPaths(event, request, gitUnstage));
  ipcMain.handle(IPC.gitDiscard, (event, request: GitPathsRequest) => runOnPaths(event, request, gitDiscard));

  ipcMain.handle(
    IPC.gitCommit,
    async (event, request: GitCommitRequest): Promise<GitActionResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return unavailableAction;
      const message = request?.message;
      if (typeof message !== 'string' || !message.trim()) {
        return { ok: false, output: 'Enter a commit message.' };
      }
      const gitRoot = await gitRootFor(git, win, request.rootPath);
      if (!gitRoot) return { ok: false, output: 'This folder is not a git repository.' };
      return gitCommit(git, gitRoot, message);
    },
  );

  ipcMain.handle(
    IPC.gitBaseline,
    async (event, { path }: { path: string }): Promise<GitBaselineResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return { isGitRepo: false, tracked: false };
      const authorizedPath = await authorizeWorkspacePath(win, path);
      try {
        return await resolveBaselineContent(git, authorizedPath);
      } catch {
        return { isGitRepo: false, tracked: false };
      }
    },
  );

  ipcMain.handle(
    IPC.gitImageDiff,
    async (event, { path }: { path: string }): Promise<GitImageDiffResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return {};
      // A deleted image still has a HEAD version to show.
      const authorizedPath = await authorizeWorkspacePath(win, path, { allowMissing: true });
      return resolveImageDiff(git, workspaceFsFor(win), authorizedPath);
    },
  );
}
