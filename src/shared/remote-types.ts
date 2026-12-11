import type { WorkspaceFolderResult } from './file-types';

/**
 * Workspaces on another machine, reached through the system `ssh` (so the user's
 * ~/.ssh/config, keys and agent apply). Written `ssh://<host>/<absolute path>`
 * in recent lists and on the command line; `<host>` is a ~/.ssh/config alias or
 * `user@host`.
 */

/** Optional tools found on the host when connecting; missing ones disable their feature. */
export interface RemoteCapabilities {
  /** `git`: Source Control, tree decorations and gutters. */
  git: boolean;
  /** `rg` (ripgrep): Find in Files honours .gitignore (it falls back to grep without it). */
  search: boolean;
  /** `inotifywait` (inotify-tools): refresh on changes made outside Carlito. */
  watch: boolean;
}

export interface RemoteWorkspaceInfo {
  host: string;
  capabilities: RemoteCapabilities;
}

export interface RemoteOpenRequest {
  host: string;
  /** Absolute path, or `~` / `~/…` for the remote home directory. */
  path: string;
}

export type RemoteOpenResult =
  | { ok: true; folder: WorkspaceFolderResult }
  | { ok: false; error: string };

export interface RemoteDisconnectedEvent {
  host: string;
  /** ssh's explanation, e.g. a timeout. */
  reason: string;
}

export interface RemoteListDirectoriesRequest {
  host: string;
  /** Absolute path, or `~` / `~/…`. */
  path: string;
}

/** Folders in a directory of a host not opened yet, to complete the path being typed. */
export type RemoteListDirectoriesResult =
  | { ok: true; directories: string[] }
  | { ok: false; error: string };

export interface RemoteHostsResult {
  /** Host aliases from ~/.ssh/config (wildcard patterns left out). */
  hosts: string[];
}

const remotePrefix = 'ssh://';

/**
 * Host names end up in `ssh`'s argument list: a leading `-` would be read as an
 * option, so only plain alias / `user@host` characters are accepted.
 */
export function isValidSshHost(host: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9._@%+-]*$/.test(host) && host.length <= 255;
}

export function isRemoteWorkspaceSpec(value: string): boolean {
  return value.startsWith(remotePrefix);
}

export function formatRemoteWorkspace(host: string, path: string): string {
  return `${remotePrefix}${host}${path.startsWith('/') ? path : `/${path}`}`;
}

/** `ssh://host/path` → host and path (`ssh://host/~/x` → `~/x`), not validated. */
export function splitRemoteWorkspace(spec: string): RemoteOpenRequest {
  const rest = spec.slice(remotePrefix.length);
  const slash = rest.indexOf('/');
  const host = slash < 0 ? rest : rest.slice(0, slash);
  let path = slash < 0 ? '~' : rest.slice(slash);
  if (path === '/~' || path.startsWith('/~/')) path = path.slice(1);
  return { host, path };
}

/** Why `host` cannot be used, or undefined when it is valid. */
export function sshHostProblem(host: string): string | undefined {
  if (isValidSshHost(host)) return undefined;
  if (/^[^:]+:\d+$/.test(host)) {
    return `Ports cannot be given in the address (${host}): add a Host entry with a Port line to ~/.ssh/config and use its name.`;
  }
  return `Invalid SSH host: ${host || '(empty)'}.`;
}

/** `ssh://host/path` → host and path (`ssh://host/~/x` → `~/x`), or undefined when invalid. */
export function parseRemoteWorkspace(spec: string): RemoteOpenRequest | undefined {
  if (!isRemoteWorkspaceSpec(spec)) return undefined;
  const request = splitRemoteWorkspace(spec);
  if (!isValidSshHost(request.host) || request.path.includes('\0')) return undefined;
  return request;
}
