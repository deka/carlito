import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

/**
 * On macOS an app started from the Finder or the Dock inherits launchd's PATH
 * (`/usr/bin:/bin:/usr/sbin:/sbin`), not the one of the user's shell: agents,
 * language servers, ripgrep or the speech program installed with Homebrew, npm or
 * cargo would not be found. Like a terminal, Carlito asks the user's login shell
 * for its PATH once, in the background, and merges it into process.env so every
 * spawn sees it.
 */

const marker = '__CARLITO_PATH__';
const shellTimeoutMs = 10_000;

let resolved: Promise<void> = Promise.resolve();

/** Prepends `entries` to PATH, keeping only absolute directories, without duplicates. */
function prependToPath(entries: string[]): void {
  const seen = new Set<string>();
  const merged: string[] = [];
  // Relative or empty entries would resolve against the cwd (an untrusted workspace).
  for (const entry of [...entries, ...(process.env.PATH ?? '').split(delimiter)]) {
    if (!entry || !isAbsolute(entry) || seen.has(entry)) continue;
    seen.add(entry);
    merged.push(entry);
  }
  process.env.PATH = merged.join(delimiter);
}

function loginShellPath(): Promise<string[]> {
  const shell = process.env.SHELL || '/bin/zsh';
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('ELECTRON_')) env[key] = value;
  }
  return new Promise((resolve) => {
    let stdout = '';
    let child;
    try {
      // `-i` reads ~/.zshrc (nvm, volta…), `-l` ~/.zprofile (Homebrew). `printenv`
      // prints PATH the same way whatever the shell (fish lists are space-separated).
      child = spawn(shell, ['-ilc', `echo ${marker}; /usr/bin/printenv PATH; echo ${marker}`], {
        cwd: homedir(),
        env,
        stdio: ['ignore', 'pipe', 'ignore'],
        detached: true,
      });
    } catch {
      resolve([]);
      return;
    }
    const timer = setTimeout(() => {
      // The shell is its own process group: also stop whatever its rc files started.
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, shellTimeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.once('error', () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.once('close', () => {
      clearTimeout(timer);
      const parts = stdout.split(marker);
      resolve(parts.length >= 3 ? parts[1].trim().split(delimiter) : []);
    });
  });
}

/**
 * Starts resolving the user's PATH (macOS only). The usual install directories are
 * added right away so early spawns already find Homebrew tools; the login shell's
 * PATH follows when it answers.
 */
export function startUserPathResolution(): void {
  if (process.platform !== 'darwin') return;
  const home = homedir();
  prependToPath(['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', join(home, '.local', 'bin')]);
  resolved = loginShellPath().then(
    (entries) => prependToPath(entries),
    () => {},
  );
}

/** Resolves once the user's PATH is known (immediately on Linux and Windows). */
export function userPathReady(): Promise<void> {
  return resolved;
}
