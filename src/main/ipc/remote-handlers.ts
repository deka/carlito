import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { WorkspaceFolderResult } from '@shared/file-types';
import { IPC } from '@shared/ipc';
import {
  isValidSshHost,
  sshHostProblem,
  type RemoteHostsResult,
  type RemoteOpenRequest,
  type RemoteOpenResult,
} from '@shared/remote-types';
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

function validRequest(request: unknown): RemoteOpenRequest | undefined {
  if (!request || typeof request !== 'object') return undefined;
  const { host, path } = request as Partial<RemoteOpenRequest>;
  if (typeof host !== 'string' || typeof path !== 'string') return undefined;
  const trimmedHost = host.trim();
  const trimmedPath = path.trim() || '~';
  if (!isValidSshHost(trimmedHost) || trimmedPath.includes('\0')) return undefined;
  if (!trimmedPath.startsWith('/') && trimmedPath !== '~' && !trimmedPath.startsWith('~/')) return undefined;
  return { host: trimmedHost, path: trimmedPath };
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
    if (!valid) {
      const host = typeof request?.host === 'string' ? request.host.trim() : '';
      const hostProblem = host ? sshHostProblem(host) : undefined;
      return {
        ok: false,
        error: hostProblem ?? 'Enter a host from your SSH config (or user@host) and an absolute path or ~.',
      };
    }
    try {
      return { ok: true, folder: await openRemoteWindowWorkspace(win, valid) };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  });

  ipcMain.handle(IPC.remoteHosts, async (): Promise<RemoteHostsResult> => {
    const hosts = new Set<string>();
    await configHosts(join(homedir(), '.ssh', 'config'), 0, hosts);
    return { hosts: [...hosts] };
  });
}
