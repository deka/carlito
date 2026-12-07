import { BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { realpathSync, watch, type FSWatcher } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { basename, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import type { WorkspaceFolderResult } from '@shared/file-types';
import { IPC } from '@shared/ipc';
import type { RemoteOpenRequest } from '@shared/remote-types';
import { formatRemoteWorkspace, isRemoteWorkspaceSpec, splitRemoteWorkspace } from '@shared/remote-types';
import { rememberWorkspace } from '../config/app-state';
import { RemoteWatcher } from '../remote/remote-watcher';
import { SshConnection } from '../remote/ssh-connection';
import { localFs, remoteFs, type WorkspaceFs } from '../remote/workspace-fs';
import { initialWorkspacePath } from '../workspace';
import { ignoredWatchNames, isIgnoredPath } from './ignored-paths';

interface RemoteWorkspace {
  connection: SshConnection;
  watcher?: RemoteWatcher;
}

interface WindowWorkspaceState {
  initialRootPath: string;
  /** Where the workspace lives: this machine (`localFs`) or an SSH host. */
  fs: WorkspaceFs;
  remote?: RemoteWorkspace;
  /** Remote folder from the command line, connected when the window first asks for its folder. */
  pendingRemote?: RemoteOpenRequest;
  allowedRoots: Set<string>;
  allowedFiles: Set<string>;
  /** Non-recursive watchers keyed by canonical directory path. */
  watchers: Map<string, FSWatcher>;
  /** Canonical path of the watched workspace root. */
  watchedRootPath?: string;
}

// Recursive fs.watch walks the whole tree synchronously on Linux (including
// node_modules), which blocks the main process on large folders such as $HOME.
// Instead, watch only the directories the user can see: the root, `.git`, the
// directories listed in the file tree and the parents of opened files.
const maxDirectoryWatchers = 1024;

interface AuthorizePathOptions {
  allowMissing?: boolean;
}

const windowWorkspaceStates = new Map<number, WindowWorkspaceState>();
const unauthorizedPathMessage = 'This file or folder is not available in the current window.';
export const notAvailableRemotelyMessage = 'This is not available in remote (SSH) workspaces yet.';

export function windowFromEvent(event: IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) throw new Error('Window not found');
  return win;
}

function createWorkspaceState(rootPath: string): WindowWorkspaceState {
  // Kept even when invalid (`ssh://host:2222/…`): connecting then says why.
  const pendingRemote = isRemoteWorkspaceSpec(rootPath) ? splitRemoteWorkspace(rootPath) : undefined;
  const normalizedRoot = pendingRemote ? '' : resolve(rootPath);
  return {
    initialRootPath: normalizedRoot,
    fs: localFs,
    pendingRemote,
    allowedRoots: new Set(pendingRemote ? [] : [normalizedRoot]),
    allowedFiles: new Set(),
    watchers: new Map(),
  };
}

export function workspaceStateFor(win: BrowserWindow): WindowWorkspaceState {
  let state = windowWorkspaceStates.get(win.webContents.id);
  if (!state) {
    state = createWorkspaceState(initialWorkspacePath());
    windowWorkspaceStates.set(win.webContents.id, state);
  }
  return state;
}

/** The window's workspace root: a local path, or a path on the SSH host for remote windows. */
export function workspaceRootFor(win: BrowserWindow): string {
  return workspaceStateFor(win).initialRootPath;
}

/**
 * True for a window on an SSH host, including one started with `carlito ssh://…`
 * that is still connecting: local features (agent, shells, dialogs) must not
 * start on this machine meanwhile.
 */
export function isRemoteWindow(win: BrowserWindow): boolean {
  const state = workspaceStateFor(win);
  return state.remote !== undefined || state.pendingRemote !== undefined;
}

/** The SSH connection of a remote window, or undefined for a local one. */
export function remoteConnectionFor(win: BrowserWindow): SshConnection | undefined {
  return workspaceStateFor(win).remote?.connection;
}

/** The disk the window's workspace lives on. */
export function workspaceFsFor(win: BrowserWindow): WorkspaceFs {
  return workspaceStateFor(win).fs;
}

/**
 * The root of a local workspace. Throws for remote windows, so code that runs
 * local processes or reads the local disk never acts on a same-named local folder.
 */
export function localWorkspaceRootFor(win: BrowserWindow): string {
  if (isRemoteWindow(win)) throw new Error(notAvailableRemotelyMessage);
  return workspaceRootFor(win);
}

function stopRemote(state: WindowWorkspaceState): void {
  const remote = state.remote;
  state.remote = undefined;
  state.fs = localFs;
  if (!remote) return;
  remote.watcher?.dispose();
  void remote.connection.close();
}

export function setWindowWorkspaceRoot(win: BrowserWindow, rootPath: string): void {
  const normalizedRoot = resolve(rootPath);
  const state = workspaceStateFor(win);
  if (state.remote) {
    stopRemote(state);
    closeWatchers(state);
    state.allowedFiles.clear();
  }
  state.pendingRemote = undefined;
  state.initialRootPath = normalizedRoot;
  // Opening another folder revokes access granted by the previous workspace root.
  state.allowedRoots.clear();
  state.allowedRoots.add(normalizedRoot);
}

/** What the renderer gets for the window's current folder. */
export function workspaceFolderResult(win: BrowserWindow): WorkspaceFolderResult {
  const state = workspaceStateFor(win);
  const rootPath = state.initialRootPath;
  const connection = state.remote?.connection;
  return {
    rootPath,
    rootUri: pathToFileURL(rootPath).toString(),
    name: basename(rootPath) || rootPath,
    ...(connection ? { remote: { host: connection.host, capabilities: { ...connection.capabilities } } } : {}),
  };
}

/** Switch `win` to a new workspace root the user chose (dialog or recent list). */
export function openWindowWorkspace(win: BrowserWindow, rootPath: string): WorkspaceFolderResult {
  setWindowWorkspaceRoot(win, rootPath);
  const normalizedRoot = workspaceRootFor(win);
  ensureWorkspaceWatcher(win, normalizedRoot);
  rememberWorkspace(normalizedRoot);
  return workspaceFolderResult(win);
}

/**
 * Connects to `request.host` and switches `win` to the folder there. The
 * current workspace stays open if the connection fails (the error is thrown).
 * `existing` is a connection to that host opened already (by the folder
 * picker): it is used instead of a new one, and left open on failure.
 */
export async function openRemoteWindowWorkspace(
  win: BrowserWindow,
  request: RemoteOpenRequest,
  existing?: SshConnection,
): Promise<WorkspaceFolderResult> {
  const connection = existing ?? new SshConnection(request.host);
  try {
    await connection.connect(request.path);
  } catch (error) {
    if (!existing) await connection.close();
    throw error;
  }
  if (win.isDestroyed()) {
    await connection.close();
    throw new Error('Window closed.');
  }
  const state = workspaceStateFor(win);
  stopRemote(state);
  closeWatchers(state);
  state.pendingRemote = undefined;
  state.remote = { connection };
  state.fs = remoteFs(connection);
  state.initialRootPath = connection.root;
  state.allowedRoots.clear();
  state.allowedRoots.add(connection.root);
  state.allowedFiles.clear();
  connection.onClose((reason) => {
    if (state.remote?.connection !== connection || win.isDestroyed()) return;
    win.webContents.send(IPC.remoteDisconnected, { host: connection.host, reason });
  });
  ensureWorkspaceWatcher(win, connection.root);
  rememberWorkspace(formatRemoteWorkspace(connection.host, connection.root));
  return workspaceFolderResult(win);
}

/** The remote folder the window was started with (`carlito ssh://…`), until it is connected. */
export function pendingRemoteFor(win: BrowserWindow): RemoteOpenRequest | undefined {
  return workspaceStateFor(win).pendingRemote;
}

/** Gives up on the window's pending remote folder and opens `fallbackPath` locally instead. */
export function abandonPendingRemote(win: BrowserWindow, fallbackPath: string): void {
  setWindowWorkspaceRoot(win, fallbackPath);
}

export async function registerAllowedFile(win: BrowserWindow, path: string): Promise<void> {
  if (!isAbsolute(path)) throw new Error(unauthorizedPathMessage);
  const state = workspaceStateFor(win);
  state.allowedFiles.add(await canonicalPath(state.fs, normalize(path), true));
}

async function canonicalPath(fs: WorkspaceFs, path: string, allowMissing: boolean): Promise<string> {
  try {
    return await fs.canonicalPath(path, allowMissing);
  } catch {
    throw new Error(unauthorizedPathMessage);
  }
}

function isInsideOrEqual(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}${sep}`);
}

/**
 * Resolve a renderer-provided path on the window's workspace disk (local or
 * SSH host) and ensure this window was granted access to it. Use the result
 * only with `workspaceFsFor(win)`.
 */
export async function authorizeWorkspacePath(
  win: BrowserWindow,
  path: string,
  options: AuthorizePathOptions = {},
): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error(unauthorizedPathMessage);

  const normalizedPath = normalize(path);
  const state = workspaceStateFor(win);
  const fs = state.fs;
  try {
    const resolvedPath = await canonicalPath(fs, normalizedPath, options.allowMissing ?? false);
    // Remote roots are canonical already (resolved when connecting).
    const roots = fs.remote
      ? [...state.allowedRoots]
      : await Promise.all([...state.allowedRoots].map((root) => canonicalPath(fs, root, false)));
    if (roots.some((root) => isInsideOrEqual(resolvedPath, root))) return resolvedPath;

    for (const file of state.allowedFiles) {
      if (resolvedPath === file) return resolvedPath;
    }
  } catch (error) {
    if (error instanceof Error && error.message === unauthorizedPathMessage) throw error;
  }

  throw new Error(unauthorizedPathMessage);
}

/**
 * Like authorizeWorkspacePath, for code that reads the local disk or runs local
 * processes on the path (git, search, the OS file manager): refuses remote windows.
 */
export async function authorizeWindowPath(
  win: BrowserWindow,
  path: string,
  options: AuthorizePathOptions = {},
): Promise<string> {
  if (isRemoteWindow(win)) throw new Error(notAvailableRemotelyMessage);
  return authorizeWorkspacePath(win, path, options);
}

export function registerWindowWorkspace(win: BrowserWindow, initialRootPath?: string): void {
  const webContentsId = win.webContents.id;
  windowWorkspaceStates.set(
    webContentsId,
    createWorkspaceState(initialRootPath ?? initialWorkspacePath()),
  );
  win.on('closed', () => {
    const state = windowWorkspaceStates.get(webContentsId);
    if (state) {
      closeWatchers(state);
      stopRemote(state);
    }
    windowWorkspaceStates.delete(webContentsId);
  });
}

/** Drops every SSH connection (app quitting). */
export function closeAllRemoteWorkspaces(): void {
  for (const state of windowWorkspaceStates.values()) stopRemote(state);
}

function closeWatchers(state: WindowWorkspaceState): void {
  for (const watcher of state.watchers.values()) watcher.close();
  state.watchers.clear();
  state.remote?.watcher?.dispose();
  if (state.remote) state.remote.watcher = undefined;
  state.watchedRootPath = undefined;
}

function canonicalPathSync(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function dropWatchersUnder(state: WindowWorkspaceState, path: string): void {
  if (path === state.watchedRootPath) return;
  for (const [directory, watcher] of state.watchers) {
    if (!isInsideOrEqual(directory, path)) continue;
    watcher.close();
    state.watchers.delete(directory);
  }
}

function sendWorkspaceChanged(win: BrowserWindow, path: string | undefined, eventType: 'rename' | 'change'): void {
  if (win.isDestroyed()) return;
  win.webContents.send(IPC.workspaceChanged, {
    rootPath: workspaceRootFor(win),
    path,
    eventType,
  });
}

function addDirectoryWatcher(win: BrowserWindow, state: WindowWorkspaceState, directory: string): void {
  const rootPath = state.watchedRootPath;
  if (!rootPath) return;
  if (state.remote) {
    state.remote.watcher?.add(directory);
    return;
  }
  if (state.watchers.has(directory)) return;
  if (state.watchers.size >= maxDirectoryWatchers) return;
  try {
    const watcher = watch(directory, (eventType, filename) => {
      const name = filename?.toString();
      const path = name ? join(directory, name) : undefined;
      if (path && isIgnoredPath(relative(rootPath, path), ignoredWatchNames)) return;
      // A deleted/recreated directory leaves a dead watcher behind; drop it so the
      // next tree listing re-watches the new directory.
      if (path && eventType === 'rename') dropWatchersUnder(state, path);
      sendWorkspaceChanged(win, path, eventType);
    });
    watcher.on('error', () => {
      watcher.close();
      if (state.watchers.get(directory) === watcher) state.watchers.delete(directory);
    });
    state.watchers.set(directory, watcher);
  } catch {
    // Missing or unreadable directory: nothing to watch.
  }
}

/** Watch a directory inside the current workspace (non-recursively). */
export function watchWorkspaceDirectory(win: BrowserWindow, path: string): void {
  const state = workspaceStateFor(win);
  const rootPath = state.watchedRootPath;
  if (!rootPath) return;
  // Remote paths reach here already canonical (authorized on the host).
  const directory = state.remote ? path : canonicalPathSync(path);
  if (!isInsideOrEqual(directory, rootPath)) return;
  if (isIgnoredPath(relative(rootPath, directory), ignoredWatchNames)) return;
  addDirectoryWatcher(win, state, directory);
}

export function ensureWorkspaceWatcher(win: BrowserWindow, rootPath: string): void {
  const state = workspaceStateFor(win);
  if (state.pendingRemote) return;
  const canonicalRoot = state.remote ? rootPath : canonicalPathSync(rootPath);
  if (state.watchedRootPath === canonicalRoot) return;
  closeWatchers(state);
  state.watchedRootPath = canonicalRoot;
  const remote = state.remote;
  if (remote?.connection.capabilities.watch) {
    remote.watcher = new RemoteWatcher(remote.connection, ({ path, eventType }) => {
      if (isIgnoredPath(relative(canonicalRoot, path), ignoredWatchNames)) return;
      sendWorkspaceChanged(win, path, eventType);
    });
  }
  addDirectoryWatcher(win, state, canonicalRoot);
  // HEAD/index changes refresh git decorations and gutters.
  addDirectoryWatcher(win, state, join(canonicalRoot, '.git'));
}
