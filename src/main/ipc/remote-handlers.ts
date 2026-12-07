import { dialog, ipcMain, type BrowserWindow, type WebContents } from 'electron';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { WorkspaceFolderResult } from '@shared/file-types';
import { IPC } from '@shared/ipc';
import {
  isValidSshHost,
  sshHostProblem,
  type RemoteHostsResult,
  type RemoteListDirectoriesRequest,
  type RemoteListDirectoriesResult,
  type RemoteOpenRequest,
  type RemoteOpenResult,
} from '@shared/remote-types';
import { SshConnection } from '../remote/ssh-connection';
import {
  abandonPendingRemote,
  ensureWorkspaceWatcher,
  openRemoteWindowWorkspace,
  pendingRemoteFor,
  windowFromEvent,
  workspaceFolderResult,
  workspaceRootFor,
} from './workspace-state';

/** Connections in progress for windows started on a remote folder, keyed by `webContents.id`. */
const pendingConnections = new Map<number, Promise<WorkspaceFolderResult>>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Connects a window started with `carlito ssh://host/path`. When that fails,
 * says why and opens the home folder instead. Undefined for other windows.
 */
export function connectPendingRemote(win: BrowserWindow): Promise<WorkspaceFolderResult> | undefined {
  const id = win.webContents.id;
  const inFlight = pendingConnections.get(id);
  if (inFlight) return inFlight;
  const request = pendingRemoteFor(win);
  if (!request) return undefined;
  const connecting = openRemoteWindowWorkspace(win, request)
    .catch(async (error: unknown) => {
      if (win.isDestroyed()) throw error;
      abandonPendingRemote(win, homedir());
      ensureWorkspaceWatcher(win, workspaceRootFor(win));
      void dialog.showMessageBox(win, {
        type: 'error',
        message: `Could not open ${request.host}:${request.path}`,
        detail: errorMessage(error),
      });
      return workspaceFolderResult(win);
    })
    .finally(() => pendingConnections.delete(id));
  pendingConnections.set(id, connecting);
  return connecting;
}

/** A host and folder path from the renderer, trimmed, or why they cannot be used. */
function validRequest(request: unknown): { request: RemoteOpenRequest } | { error: string } {
  const { host, path } = (request && typeof request === 'object' ? request : {}) as Partial<RemoteOpenRequest>;
  const trimmedHost = typeof host === 'string' ? host.trim() : '';
  const trimmedPath = (typeof path === 'string' ? path.trim() : '') || '~';
  if (!trimmedHost) return { error: 'Enter a host from your SSH config, or user@host.' };
  const hostProblem = sshHostProblem(trimmedHost);
  if (hostProblem) return { error: hostProblem };
  if (trimmedPath.includes('\0') || !(trimmedPath.startsWith('/') || trimmedPath === '~' || trimmedPath.startsWith('~/'))) {
    return { error: `The folder must be an absolute path (/srv/app) or start with ~ (~/project), not ${trimmedPath}.` };
  }
  return { request: { host: trimmedHost, path: trimmedPath } };
}

/**
 * Connections the folder picker opened to complete paths, keyed by
 * `webContents.id`: one host at a time, handed over to the window when the
 * folder is opened, closed when the picker or the window closes.
 */
const browseConnections = new Map<number, { connection: SshConnection; ready: Promise<void> }>();

/** Connections whose cleanup listeners are registered already. */
const watchedBrowseConnections = new WeakSet<SshConnection>();

function endBrowse(id: number): void {
  const browse = browseConnections.get(id);
  if (!browse) return;
  browseConnections.delete(id);
  void browse.connection.close();
}

function keepBrowseConnection(sender: WebContents, connection: SshConnection, ready: Promise<void>): void {
  const id = sender.id;
  if (browseConnections.get(id)?.connection !== connection) endBrowse(id);
  browseConnections.set(id, { connection, ready });
  if (watchedBrowseConnections.has(connection)) return;
  watchedBrowseConnections.add(connection);
  // A failed or dropped connection is not reused: the next request starts over.
  void ready.then(
    () => undefined,
    () => {
      if (browseConnections.get(id)?.connection === connection) browseConnections.delete(id);
    },
  );
  connection.onClose(() => {
    if (browseConnections.get(id)?.connection === connection) browseConnections.delete(id);
  });
  sender.once('destroyed', () => {
    if (browseConnections.get(id)?.connection === connection) endBrowse(id);
  });
}

/** The picker's connection to `host` (opening it if needed). Throws a readable message. */
async function browseConnection(sender: WebContents, host: string): Promise<SshConnection> {
  const existing = browseConnections.get(sender.id);
  if (existing && existing.connection.host === host && !existing.connection.isClosed) {
    await existing.ready;
    return existing.connection;
  }
  const connection = new SshConnection(host);
  const ready = connection.open().catch(async (error: unknown) => {
    await connection.close();
    throw error;
  });
  keepBrowseConnection(sender, connection, ready);
  await ready;
  return connection;
}

/** Takes the picker's connection to `host` for opening a folder, if it is up. */
async function takeBrowseConnection(id: number, host: string): Promise<SshConnection | undefined> {
  const browse = browseConnections.get(id);
  if (!browse) return undefined;
  browseConnections.delete(id);
  if (browse.connection.host !== host) {
    void browse.connection.close();
    return undefined;
  }
  const up = await browse.ready.then(
    () => true,
    () => false,
  );
  return up && !browse.connection.isClosed ? browse.connection : undefined;
}

const maxIncludeDepth = 5;

/** Files an `Include` pattern names; `*` and `?` are supported in the last component. */
async function includedFiles(pattern: string, baseDir: string): Promise<string[]> {
  const expanded = pattern.startsWith('~/') ? join(homedir(), pattern.slice(2)) : pattern;
  const path = isAbsolute(expanded) ? expanded : join(baseDir, expanded);
  const name = basename(path);
  if (!/[*?]/.test(name)) return [path];
  const regex = new RegExp(
    `^${name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
  );
  const entries = await readdir(dirname(path)).catch(() => [] as string[]);
  return entries.filter((entry) => regex.test(entry)).sort().map((entry) => join(dirname(path), entry));
}

/** `Host` aliases of an ssh_config file and the files it includes (patterns left out). */
async function configHosts(path: string, depth: number, hosts: Set<string>): Promise<void> {
  const content = await readFile(path, 'utf8').catch(() => '');
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    const match = /^(\w+)\s*(?:=\s*|\s)(.*)$/.exec(line);
    if (!match) continue;
    const keyword = match[1]!.toLowerCase();
    const values = match[2]!.split(/\s+/).map((value) => value.replace(/^"|"$/g, '')).filter(Boolean);
    if (keyword === 'host') {
      for (const value of values) {
        if (!value.startsWith('!') && !/[*?]/.test(value) && isValidSshHost(value)) hosts.add(value);
      }
    } else if (keyword === 'include' && depth < maxIncludeDepth) {
      for (const pattern of values) {
        for (const file of await includedFiles(pattern, join(homedir(), '.ssh'))) {
          await configHosts(file, depth + 1, hosts);
        }
      }
    }
  }
}

export function registerRemoteHandlers(): void {
  ipcMain.handle(IPC.remoteOpen, async (event, request: RemoteOpenRequest): Promise<RemoteOpenResult> => {
    const win = windowFromEvent(event);
    const valid = validRequest(request);
    if ('error' in valid) return { ok: false, error: valid.error };
    const browse = await takeBrowseConnection(event.sender.id, valid.request.host);
    try {
      return { ok: true, folder: await openRemoteWindowWorkspace(win, valid.request, browse) };
    } catch (error) {
      // The folder was wrong, not the connection: keep it for completing another path.
      if (browse && !browse.isClosed && !event.sender.isDestroyed()) {
        keepBrowseConnection(event.sender, browse, Promise.resolve());
      }
      return { ok: false, error: errorMessage(error) };
    }
  });

  ipcMain.handle(
    IPC.remoteListDirectories,
    async (event, request: RemoteListDirectoriesRequest): Promise<RemoteListDirectoriesResult> => {
      const valid = validRequest(request);
      if ('error' in valid) return { ok: false, error: valid.error };
      try {
        const connection = await browseConnection(event.sender, valid.request.host);
        return { ok: true, directories: await connection.listDirectories(valid.request.path) };
      } catch (error) {
        return { ok: false, error: errorMessage(error) };
      }
    },
  );

  ipcMain.handle(IPC.remoteBrowseEnd, (event) => endBrowse(event.sender.id));

  ipcMain.handle(IPC.remoteHosts, async (): Promise<RemoteHostsResult> => {
    const hosts = new Set<string>();
    await configHosts(join(homedir(), '.ssh', 'config'), 0, hosts);
    return { hosts: [...hosts] };
  });
}
