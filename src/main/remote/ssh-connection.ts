import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RemoteCapabilities } from '@shared/remote-types';
import { sshHostProblem } from '@shared/remote-types';
import { describeSshFailure, describeSshSpawnFailure } from './ssh-errors';

/**
 * One SSH connection per remote window, through the system `ssh`: the user's
 * ~/.ssh/config (aliases, keys, ProxyJump) and agent apply as in a terminal.
 * A master connection is opened once (ControlMaster); every operation then
 * runs as a cheap session multiplexed over it.
 *
 * Every remote operation is a small POSIX `sh` script with its values passed as
 * positional arguments, never spliced into the script. The command line ssh
 * sends is parsed by the user's login shell (bash, zsh, fish…), which do not
 * all read quotes the same way (fish unescapes `\\` and `\'` inside single
 * quotes). So the values (file names come from the host and may hold anything)
 * travel base64-encoded and are decoded by `sh` itself; the scripts are
 * single-quoted and never contain `\\` or `\'` (a lone backslash such as
 * find's `\0` is read as is).
 */

const connectTimeoutMs = 30_000;
const probeTimeoutMs = 30_000;
const defaultExecTimeoutMs = 60_000;
const defaultMaxBytes = 256 * 1024 * 1024;
/**
 * sshd allows 10 sessions per connection by default; the watcher needs one or
 * two (terminals use connections of their own).
 */
const maxConcurrentExecs = 4;

/**
 * Turns the base64 arguments back into values: `$1` is the number of
 * `NAME=value` environment entries that come first, the rest are the script's
 * positional arguments. `x` keeps trailing newlines from `$(…)`.
 */
const decodeArgsScript = [
  'carlito_decode() { printf %s "$1" | base64 -d; echo x; }',
  'carlito_n=$1; shift',
  'while [ "$carlito_n" -gt 0 ]; do carlito_v=$(carlito_decode "$1"); export "${carlito_v%x}"; shift; carlito_n=$((carlito_n - 1)); done',
  'carlito_n=$#',
  'while [ "$carlito_n" -gt 0 ]; do carlito_v=$(carlito_decode "$1"); shift; set -- "$@" "${carlito_v%x}"; carlito_n=$((carlito_n - 1)); done',
  'unset carlito_n carlito_v',
].join('\n');

function base64Word(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export class RemoteCommandError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
  }
}

export interface ExecOptions {
  stdin?: Buffer | string;
  timeoutMs?: number;
  /** stdout above this size fails the command. */
  maxBytes?: number;
  /** Environment variables exported on the host before the script runs. */
  env?: Record<string, string>;
}

export interface ExecResult {
  exitCode: number | null;
  stdout: Buffer;
  stderr: string;
}

/** A command to start with node-pty or child_process: ssh plus its arguments. */
export interface SshCommand {
  file: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

function sshEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('ELECTRON_')) env[key] = value;
  }
  return env;
}

/**
 * Asks the login shell for PATH (tools installed in ~/.local/bin, nvm, cargo…
 * are missing from the PATH of a non-interactive session), then reports what
 * the connection needs. `$1` is the requested folder.
 */
const probeScript = [
  'root=$1',
  'case $root in "~") root=$HOME ;; "~/"*) root=$HOME/${root#??} ;; esac',
  't=; command -v timeout >/dev/null 2>&1 && t="timeout 10"',
  'p=$($t "${SHELL:-/bin/sh}" -ilc "echo __CARLITO__; printenv PATH" </dev/null 2>/dev/null)',
  'p=${p##*__CARLITO__}; p=${p#?}',
  '[ -n "$p" ] && PATH=$p:$PATH',
  'echo "os=$(uname -s)"',
  'echo "path=$PATH"',
  'if [ -d "$root" ]; then echo "root=$(cd -- "$root" && pwd -P)"; else echo "missing=$root"; fi',
  'for tool in git rg inotifywait realpath mktemp base64; do command -v "$tool" >/dev/null 2>&1 && echo "has=$tool"; done',
  "find / -maxdepth 0 -printf '' >/dev/null 2>&1 && echo has=gnufind",
  'true',
].join('\n');

const maxListedDirectories = 5000;

/** `$1` is the folder; prints the names of its sub-folders, NUL-separated. */
const listDirectoriesScript = [
  'dir=$1',
  'case $dir in "~") dir=$HOME ;; "~/"*) dir=$HOME/${dir#??} ;; esac',
  'cd -- "$dir" 2>/dev/null || exit 0',
  "find . -mindepth 1 -maxdepth 1 -xtype d -printf '%f\\0' 2>/dev/null",
  'true',
].join('\n');

interface ProbeResult {
  os: string;
  path: string;
  root?: string;
  missing?: string;
  tools: Set<string>;
}

function parseProbe(output: string): ProbeResult {
  const result: ProbeResult = { os: '', path: '', tools: new Set() };
  for (const line of output.split('\n')) {
    const equals = line.indexOf('=');
    if (equals < 0) continue;
    const key = line.slice(0, equals);
    const value = line.slice(equals + 1);
    if (key === 'os') result.os = value;
    else if (key === 'path') result.path = value;
    else if (key === 'root') result.root = value;
    else if (key === 'missing') result.missing = value;
    else if (key === 'has') result.tools.add(value);
  }
  return result;
}

export class SshConnection {
  /** Canonical absolute path of the workspace folder on the host. */
  root = '';
  capabilities: RemoteCapabilities = { git: false, search: false, watch: false };
  private remotePath = '';
  private controlDir?: string;
  private master?: ChildProcess;
  private closed = false;
  private running = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly closeListeners = new Set<(reason: string) => void>();

  constructor(readonly host: string) {
    const problem = sshHostProblem(host);
    if (problem) throw new Error(problem);
  }

  private get controlPath(): string {
    if (!this.controlDir) throw new Error('Not connected.');
    return join(this.controlDir, 'c');
  }

  /** Options for sessions multiplexed over the master connection. */
  private clientArgs(): string[] {
    return ['-o', `ControlPath=${this.controlPath}`, '-o', 'ControlMaster=no', '-o', 'BatchMode=yes'];
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Opens the master connection (once). Throws a readable message. */
  async open(): Promise<void> {
    if (this.closed) throw new Error(`Disconnected from ${this.host}.`);
    if (this.controlDir) return;
    // Short and private: socket paths are limited to ~104 bytes on macOS.
    this.controlDir = await mkdtemp(join(tmpdir(), 'carlito-ssh-'));
    await this.startMaster();
  }

  /** Opens the master connection if needed, then checks the host and folder. Throws a readable message. */
  async connect(requestedPath: string): Promise<void> {
    await this.open();
    const probe = parseProbe(
      (await this.runScript(probeScript, [requestedPath], { timeoutMs: probeTimeoutMs, raw: true })).stdout.toString(
        'utf8',
      ),
    );
    if (probe.os !== 'Linux') {
      throw new Error(`${this.host} runs ${probe.os || 'an unknown system'}: remote folders need a Linux host.`);
    }
    const missingTools = ['realpath', 'mktemp', 'base64', 'gnufind'].filter((tool) => !probe.tools.has(tool));
    if (missingTools.length > 0) {
      const names = missingTools.map((tool) => (tool === 'gnufind' ? 'GNU find' : tool));
      throw new Error(`${this.host} lacks ${names.join(', ')} (GNU coreutils and findutils are needed).`);
    }
    if (!probe.root) throw new Error(`No folder at ${probe.missing ?? requestedPath} on ${this.host}.`);
    this.root = probe.root;
    this.remotePath = probe.path;
    this.capabilities = {
      git: probe.tools.has('git'),
      search: probe.tools.has('rg'),
      watch: probe.tools.has('inotifywait'),
    };
  }

  private startMaster(): Promise<void> {
    return new Promise((resolve, reject) => {
      let stderr = '';
      let settled = false;
      const master = spawn(
        'ssh',
        [
          '-M',
          '-N',
          '-o', `ControlPath=${this.controlPath}`,
          '-o', 'ControlPersist=no',
          // No terminal to type a password or accept a host key into: fail with ssh's message instead.
          '-o', 'BatchMode=yes',
          '-o', 'ConnectTimeout=20',
          '-o', 'ServerAliveInterval=15',
          '-o', 'ServerAliveCountMax=3',
          '--',
          this.host,
        ],
        { env: sshEnv(), stdio: ['ignore', 'ignore', 'pipe'] },
      );
      this.master = master;
      master.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-8192);
      });
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearInterval(poll);
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      // The control socket appears once authentication succeeded.
      const poll = setInterval(() => {
        if (existsSync(this.controlPath)) finish();
      }, 50);
      const timer = setTimeout(() => {
        master.kill();
        finish(
          new Error(
            `${this.host} did not answer within ${connectTimeoutMs / 1000} seconds: it may be turned off or unreachable from this network.`,
          ),
        );
      }, connectTimeoutMs);
      master.once('error', (error) => finish(new Error(describeSshSpawnFailure(error))));
      master.once('exit', () => {
        const reason = describeSshFailure(stderr, this.host, `Lost the connection to ${this.host}.`);
        finish(new Error(reason));
        if (!this.closed) {
          // Later operations fail fast instead of ssh opening fresh connections.
          this.closed = true;
          for (const listener of this.closeListeners) listener(reason);
          this.closeListeners.clear();
          const dir = this.controlDir;
          if (dir) void rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
      });
    });
  }

  /** Called once if the master connection drops (not after close()). */
  onClose(listener: (reason: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /**
   * The command line ssh runs on the host: `sh -c <decoder + script> sh <count>
   * <env…> <args…>`, values base64-encoded, with the session PATH.
   */
  private remoteCommand(script: string, args: readonly string[], env: Record<string, string> = {}): string {
    const assignments = Object.entries({ ...(this.remotePath ? { PATH: this.remotePath } : {}), ...env }).map(
      ([key, value]) => `${key}=${value}`,
    );
    // Quoted so that an empty value still is a word (base64 itself has no quotes).
    const values = [...assignments, ...args].map((value) => shellQuote(base64Word(value)));
    return ['sh', '-c', shellQuote(`${decodeArgsScript}\n${script}`), 'sh', String(assignments.length), ...values].join(' ');
  }

  /** `ssh` arguments running `script` on the host; for long-lived processes (terminal, watcher). */
  command(
    script: string,
    args: readonly string[],
    options: { tty?: boolean; env?: Record<string, string>; dedicated?: boolean } = {},
  ): SshCommand {
    if (this.closed) throw new Error(`Disconnected from ${this.host}.`);
    // `dedicated`: a connection of its own (authenticated again through the agent), not a master session.
    const connectionArgs = options.dedicated
      ? ['-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'BatchMode=yes']
      : this.clientArgs();
    return {
      file: 'ssh',
      args: [
        ...connectionArgs,
        options.tty ? '-tt' : '-T',
        '--',
        this.host,
        this.remoteCommand(script, args, options.env),
      ],
      env: sshEnv(),
    };
  }

  private async acquire(): Promise<void> {
    if (this.running < maxConcurrentExecs) {
      this.running += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }

  /**
   * Runs `script` with positional `args` and resolves with its output. Rejects
   * with a RemoteCommandError carrying the script's stderr when it exits non-zero
   * (unless `raw`, which resolves whatever the exit code).
   */
  async runScript(
    script: string,
    args: readonly string[],
    options: ExecOptions & { raw?: boolean } = {},
  ): Promise<ExecResult> {
    await this.acquire();
    try {
      return await this.execOnce(script, args, options);
    } finally {
      this.release();
    }
  }

  private execOnce(script: string, args: readonly string[], options: ExecOptions & { raw?: boolean }): Promise<ExecResult> {
    const { file, args: sshArgs, env } = this.command(script, args, { env: options.env });
    const maxBytes = options.maxBytes ?? defaultMaxBytes;
    return new Promise((resolve, reject) => {
      const child = spawn(file, sshArgs, { env, stdio: ['pipe', 'pipe', 'pipe'] });
      const chunks: Buffer[] = [];
      let size = 0;
      let stderr = '';
      let failure: Error | undefined;
      const timer = setTimeout(() => {
        failure = new Error(`Timed out waiting for ${this.host}.`);
        child.kill();
      }, options.timeoutMs ?? defaultExecTimeoutMs);
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > maxBytes) {
          failure ??= new Error('The file is too large.');
          child.kill();
          return;
        }
        chunks.push(chunk);
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-16_384);
      });
      child.stdin.on('error', () => {
        // The script may exit without reading its input; the exit code tells.
      });
      child.once('error', (error) => {
        failure ??= new Error(describeSshSpawnFailure(error));
      });
      child.once('close', (exitCode) => {
        clearTimeout(timer);
        if (failure) {
          reject(failure);
          return;
        }
        const result = { exitCode, stdout: Buffer.concat(chunks), stderr };
        if (options.raw || exitCode === 0) {
          resolve(result);
          return;
        }
        // 255 is ssh's own failure (connection lost), not the script's.
        const message =
          exitCode === 255
            ? describeSshFailure(stderr, this.host, `Lost the connection to ${this.host}.`)
            : stderr.trim().split('\n').slice(-3).join('\n') || `Command failed on ${this.host} (exit ${exitCode}).`;
        reject(new RemoteCommandError(message, exitCode, stderr));
      });
      child.stdin.end(options.stdin ?? '');
    });
  }

  /**
   * Names of the folders in `path` (absolute, `~` or `~/…`; links to folders
   * included), for completing a path before a folder is opened. Empty when
   * `path` is not a readable folder.
   */
  async listDirectories(path: string): Promise<string[]> {
    const result = await this.runScript(listDirectoriesScript, [path], { timeoutMs: probeTimeoutMs, raw: true });
    if (result.exitCode === 255) {
      throw new Error(describeSshFailure(result.stderr, this.host, `Lost the connection to ${this.host}.`));
    }
    return result.stdout
      .toString('utf8')
      .split('\0')
      .filter((name) => name && name !== '.' && name !== '..')
      .slice(0, maxListedDirectories);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.closeListeners.clear();
    if (this.master && this.master.exitCode === null) this.master.kill();
    const dir = this.controlDir;
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
