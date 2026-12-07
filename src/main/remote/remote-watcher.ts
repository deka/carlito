import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import type { SshConnection } from './ssh-connection';

export type RemoteWatchEvent = { path: string; eventType: 'rename' | 'change' };

/** Same budget as local watching: only the directories the user can see. */
const maxDirectories = 1024;
const restartDelayMs = 150;
/** The previous watcher keeps running this long, so nothing is missed while the new one sets up. */
const handoverMs = 2000;

/**
 * Reads the folders on stdin, one per line up to an empty line (a long list
 * would not fit on the command line), keeps out those that no longer exist
 * (inotifywait refuses to start if any is missing), then watches the rest,
 * non-recursively. inotifywait runs in the background until stdin closes,
 * which happens when Carlito stops this watcher or the connection drops:
 * without that, a watcher on a quiet folder would stay on the host (holding
 * an inotify instance) until its next event.
 */
const watchScript = [
  'set --',
  'while IFS= read -r d && [ -n "$d" ]; do [ -d "$d" ] && set -- "$@" "$d"; done',
  '[ "$#" -gt 0 ] || exit 0',
  "inotifywait -m -q --format '%e/%w%f' -e modify,attrib,close_write,create,delete,moved_from,moved_to,delete_self,move_self -- \"$@\" </dev/null &",
  'w=$!',
  'cat >/dev/null',
  'kill "$w" 2>/dev/null',
].join('\n');

const renameEvents = /CREATE|DELETE|MOVED|MOVE_SELF/;

/**
 * Watches directories on an SSH host with `inotifywait` (one process for all
 * of them, restarted when the list changes).
 */
export class RemoteWatcher {
  private readonly directories = new Set<string>();
  private proc?: ChildProcess;
  /** The previous watcher, kept a moment while the new one sets up. */
  private handover?: { proc: ChildProcess; timer: NodeJS.Timeout };
  private timer?: NodeJS.Timeout;
  private disposed = false;

  constructor(
    private readonly connection: SshConnection,
    private readonly onEvent: (event: RemoteWatchEvent) => void,
  ) {}

  has(directory: string): boolean {
    return this.directories.has(directory);
  }

  add(directory: string): void {
    if (this.disposed || this.directories.has(directory) || this.directories.size >= maxDirectories) return;
    this.directories.add(directory);
    this.schedule();
  }

  /** Forgets `path` and the directories below it (deleted or renamed). */
  dropUnder(path: string): void {
    let changed = false;
    for (const directory of this.directories) {
      if (directory === path || directory.startsWith(`${path}/`)) {
        this.directories.delete(directory);
        changed = true;
      }
    }
    if (changed) this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.restart(), restartDelayMs);
  }

  /** Closing stdin ends the remote script, which stops inotifywait. */
  private static stopProcess(proc: ChildProcess): void {
    proc.stdin?.end();
    if (proc.exitCode === null) proc.kill();
  }

  private endHandover(): void {
    if (!this.handover) return;
    clearTimeout(this.handover.timer);
    RemoteWatcher.stopProcess(this.handover.proc);
    this.handover = undefined;
  }

  private stop(): void {
    this.endHandover();
    const proc = this.proc;
    this.proc = undefined;
    if (proc) RemoteWatcher.stopProcess(proc);
  }

  private restart(): void {
    // At most one previous watcher at a time: each one is an SSH session.
    this.endHandover();
    const previous = this.proc;
    this.proc = undefined;
    if (this.disposed || this.directories.size === 0) {
      if (previous) RemoteWatcher.stopProcess(previous);
      return;
    }
    if (previous) {
      const timer = setTimeout(() => this.endHandover(), handoverMs);
      timer.unref();
      this.handover = { proc: previous, timer };
    }
    let command;
    try {
      command = this.connection.command(watchScript, []);
    } catch {
      return;
    }
    // stdin stays open (nothing is written): its end tells the remote script to stop.
    const proc = spawn(command.file, command.args, { env: command.env, stdio: ['pipe', 'pipe', 'ignore'] });
    proc.stdin?.on('error', () => undefined);
    const list = [...this.directories].filter((directory) => !directory.includes('\n'));
    proc.stdin?.write(`${list.join('\n')}\n\n`);
    this.proc = proc;
    let pending = '';
    proc.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) this.handleLine(line);
    });
    proc.once('error', () => {
      if (this.proc === proc) this.proc = undefined;
    });
    proc.once('exit', () => {
      if (this.proc === proc) this.proc = undefined;
    });
  }

  private handleLine(line: string): void {
    // `EVENT[,EVENT…]/<directory>/<name>`: event names never contain a slash.
    const slash = line.indexOf('/');
    if (slash < 0) return;
    const events = line.slice(0, slash);
    const path = line.slice(slash + 1).replace(/(.)\/+$/, '$1');
    const eventType = renameEvents.test(events) ? 'rename' : 'change';
    if (eventType === 'rename' && events.includes('ISDIR')) this.dropUnder(path);
    if (/DELETE_SELF|MOVE_SELF/.test(events)) this.dropUnder(path);
    this.onEvent({ path, eventType });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.stop();
    this.directories.clear();
  }
}
