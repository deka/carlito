import { ipcMain, type BrowserWindow } from 'electron';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { IPC } from '@shared/ipc';
import type {
  GitActionResult,
  GitBaselineResult,
  GitBranchResult,
  GitCommitRequest,
  GitDiffRequest,
  GitImageDiffResult,
  GitPathsRequest,
  GitPullResult,
  GitStatusResult,
  GitTextDiffResult,
} from '@shared/file-types';
import {
  gitCommit,
  gitDiscard,
  gitExec,
  gitExecBytes,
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

/**
 * The repository holding `path`. A deleted file's folder may have gone with
 * it: then git is asked from the closest folder still on disk.
 */
async function repoRootOf(git: GitRunner, path: string): Promise<string> {
  let cwd = dirname(path);
  try {
    return await gitExec(git, ['rev-parse', '--show-toplevel'], cwd);
  } catch (error) {
    while (!(await git.exists(cwd)) && dirname(cwd) !== cwd) cwd = dirname(cwd);
    if (cwd === dirname(path)) throw error;
    return gitExec(git, ['rev-parse', '--show-toplevel'], cwd);
  }
}

interface RepoFile {
  rootPath: string;
  /** Relative to the repository root, with the forward slashes git object names use. */
  relativePath: string;
}

async function repoFileOf(git: GitRunner, path: string): Promise<RepoFile> {
  const rootPath = await repoRootOf(git, path);
  return { rootPath, relativePath: relative(rootPath, path).split(sep).join('/') };
}

/** Content of a git object such as `HEAD:<path>`; undefined when it does not exist. */
function showObject(git: GitRunner, { rootPath }: RepoFile, object: string): Promise<Buffer | undefined> {
  return gitExecBytes(git, ['show', object], rootPath).catch(() => undefined);
}

function headVersion(git: GitRunner, file: RepoFile): Promise<Buffer | undefined> {
  return showObject(git, file, `HEAD:${file.relativePath}`);
}

/**
 * The staged version of a file; undefined when the index has no entry for it.
 * A file in conflict has no single staged version: like VS Code, use HEAD.
 */
async function indexVersion(git: GitRunner, file: RepoFile): Promise<Buffer | undefined> {
  const staged = await showObject(git, file, `:0:${file.relativePath}`);
  if (staged) return staged;
  const unmerged = await gitExec(
    git,
    ['ls-files', '--unmerged', '--', `:(literal)${file.relativePath}`],
    file.rootPath,
  ).catch(() => '');
  return unmerged ? headVersion(git, file) : undefined;
}

/**
 * The two sides of a file's changes, as in VS Code's Source Control: HEAD →
 * index for Staged Changes, index → work tree for Changes (`modified` is then
 * left to the caller, which reads the file itself).
 */
async function diffSides(
  git: GitRunner,
  path: string,
  staged: boolean,
): Promise<{ original?: Buffer; modified?: Buffer }> {
  const file = await repoFileOf(git, path);
  const [original, modified] = await Promise.all([
    staged ? headVersion(git, file) : indexVersion(git, file),
    staged ? indexVersion(git, file) : undefined,
  ]);
  return { original, modified };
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
      if (!git) return { isGitRepo: false };
      const authorizedPath = await authorizeWorkspacePath(win, path);
      try {
        const content = await indexVersion(git, await repoFileOf(git, authorizedPath));
        return { isGitRepo: true, content: content?.toString('utf8') ?? '' };
      } catch {
        return { isGitRepo: false };
      }
    },
  );

  ipcMain.handle(
    IPC.gitTextDiff,
    async (event, { path, staged }: GitDiffRequest): Promise<GitTextDiffResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return { isGitRepo: false, original: '' };
      // A deleted file still has a version in HEAD or the index to compare with.
      const authorizedPath = await authorizeWorkspacePath(win, path, { allowMissing: true });
      try {
        const sides = await diffSides(git, authorizedPath, staged === true);
        return {
          isGitRepo: true,
          original: sides.original?.toString('utf8') ?? '',
          modified: staged === true ? (sides.modified?.toString('utf8') ?? '') : undefined,
        };
      } catch {
        return { isGitRepo: false, original: '' };
      }
    },
  );

  ipcMain.handle(
    IPC.gitImageDiff,
    async (event, { path, staged }: GitDiffRequest): Promise<GitImageDiffResult> => {
      const win = windowFromEvent(event);
      const git = gitRunnerFor(win);
      if (!git) return {};
      const authorizedPath = await authorizeWorkspacePath(win, path, { allowMissing: true });
      const [sides, workTree] = await Promise.all([
        diffSides(git, authorizedPath, staged === true),
        staged === true
          ? undefined
          : git.exists(authorizedPath).then((exists) =>
              exists ? readImageDataUrl(workspaceFsFor(win), authorizedPath) : undefined,
            ),
      ]);
      const dataUrl = (bytes?: Buffer) => (bytes ? imageBytesDataUrl(authorizedPath, bytes) : undefined);
      return { original: dataUrl(sides.original), modified: staged === true ? dataUrl(sides.modified) : workTree };
    },
  );
}
