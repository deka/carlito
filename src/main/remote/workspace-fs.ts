import { cp, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { SshConnection } from './ssh-connection';
import { RemoteCommandError } from './ssh-connection';

export interface WorkspaceDirEntry {
  name: string;
  isDirectory: boolean;
}

/**
 * File operations on the disk a window's workspace lives on: this machine, or
 * a host reached over SSH. Paths are absolute, already authorized for the window.
 */
export interface WorkspaceFs {
  readonly remote: boolean;
  readFile(path: string, maxBytes?: number): Promise<Buffer>;
  writeFile(path: string, content: string): Promise<void>;
  /** Creates an empty file; fails if the path exists. */
  createFile(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Removes a file or a folder with its content. */
  remove(path: string): Promise<void>;
  /** Renames/moves; fails if the destination exists. */
  rename(source: string, destination: string): Promise<void>;
  copy(source: string, destination: string): Promise<void>;
  /** `directory`, `file` (anything else that exists) or undefined when missing; follows symlinks. */
  kind(path: string): Promise<'directory' | 'file' | undefined>;
  listDirectory(path: string): Promise<WorkspaceDirEntry[]>;
  /**
   * Every file and folder below `path` in one call (paths relative to it),
   * skipping folders named in `skipNames`. Only on remote disks, where listing
   * folder by folder would cost a round trip each.
   */
  listDescendants?(path: string, skipNames: Iterable<string>): Promise<WorkspaceDirEntry[]>;
  /**
   * Canonical path (symlinks resolved). With `allowMissing`, missing trailing
   * components are kept as written; otherwise a missing path throws.
   */
  canonicalPath(path: string, allowMissing: boolean): Promise<string>;
}

const missingMessage = 'This file or folder does not exist.';

async function localCanonical(path: string, allowMissing: boolean): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!allowMissing || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(await localCanonical(parent, true), basename(path));
  }
}

export const localFs: WorkspaceFs = {
  remote: false,
  async readFile(path, maxBytes) {
    if (maxBytes === undefined) return readFile(path);
    const file = await open(path, 'r');
    try {
      const stats = await file.stat();
      if (!stats.isFile()) throw new Error('Not a file.');
      if (stats.size > maxBytes) throw new Error('The file is too large.');
      return await file.readFile();
    } finally {
      await file.close();
    }
  },
  writeFile: (path, content) => writeFile(path, content, 'utf8'),
  createFile: (path) => writeFile(path, '', { encoding: 'utf8', flag: 'wx' }),
  mkdir: async (path) => {
    await mkdir(path);
  },
  remove: (path) => rm(path, { recursive: true, force: false }),
  async rename(source, destination) {
    if (await this.kind(destination)) throw new Error('A file or folder with that name already exists');
    try {
      await rename(source, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      const isDirectory = (await stat(source)).isDirectory();
      await cp(source, destination, { recursive: isDirectory, errorOnExist: true, force: false });
      await rm(source, { recursive: true, force: true });
    }
  },
  async copy(source, destination) {
    const isDirectory = (await stat(source)).isDirectory();
    await cp(source, destination, { recursive: isDirectory, errorOnExist: true, force: false });
  },
  async kind(path) {
    try {
      return (await stat(path)).isDirectory() ? 'directory' : 'file';
    } catch {
      try {
        // A dangling symlink still exists (lstat does not follow it).
        await lstat(path);
        return 'file';
      } catch {
        return undefined;
      }
    }
  },
  async listDirectory(path) {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }));
  },
  canonicalPath: localCanonical,
};

const removeScript = 'rm -rf -- "$1"';
const mkdirScript = 'mkdir -- "$1"';
const existsCheck =
  'if [ -e "$2" ] || [ -L "$2" ]; then echo "A file or folder with that name already exists" >&2; exit 3; fi; ';
const createScript = existsCheck.replaceAll('$2', '$1') + 'set -C; : > "$1"';
const kindScript = 'if [ -d "$1" ]; then echo d; elif [ -e "$1" ] || [ -L "$1" ]; then echo f; fi';
/** Never clobbers: `-T` keeps `mv`/`cp` from moving into an existing folder of that name. */
const renameScript = `${existsCheck}mv -T -- "$1" "$2"`;
const copyScript = `${existsCheck}cp -R -T --preserve=mode,timestamps -- "$1" "$2"`;
const descendantsScript = [
  'root=$1; shift',
  'n=$#; i=0',
  'while [ "$i" -lt "$n" ]; do name=$1; shift; set -- "$@" -o -name "$name"; i=$((i + 1)); done',
  "find \"$root\" -mindepth 1 \"(\" -false \"$@\" \")\" -prune -o -printf '%y/%P\\0'",
].join('\n');
const listScript = "find \"$1\" -mindepth 1 -maxdepth 1 -printf '%y/%f\\0'";
const readScript =
  'if [ ! -f "$1" ]; then echo "Not a file." >&2; exit 3; fi; ' +
  'if [ -n "$2" ] && [ "$(stat -c %s -- "$1")" -gt "$2" ]; then echo "The file is too large." >&2; exit 3; fi; ' +
  'cat -- "$1"';
/**
 * Uploads to a temporary file next to the target first: a connection dropped
 * mid-transfer then leaves the file untouched instead of truncated. Copying the
 * bytes into the target (rather than renaming) keeps its permissions, owner
 * and hard links. `$2` is the expected size.
 */
const writeScript = [
  't=$(mktemp "$(dirname -- "$1")/.carlito-save.XXXXXX") || exit 1',
  'if cat > "$t" && [ "$(wc -c < "$t")" -eq "$2" ]; then cat -- "$t" > "$1"; s=$?; else echo "Upload interrupted." >&2; s=1; fi',
  'rm -f -- "$t"',
  'exit $s',
].join('\n');

/** `realpath -m` accepts missing components, `-e` requires the whole path. */
const canonicalScript = 'realpath "$2" -- "$1"';

/** `find -printf '%y/<name>\\0'` records. */
function parseEntries(output: string): WorkspaceDirEntry[] {
  const entries: WorkspaceDirEntry[] = [];
  for (const record of output.split('\0')) {
    const slash = record.indexOf('/');
    if (slash < 0 || slash === record.length - 1) continue;
    entries.push({ name: record.slice(slash + 1), isDirectory: record.slice(0, slash) === 'd' });
  }
  return entries;
}

export function remoteFs(connection: SshConnection): WorkspaceFs {
  const run = (script: string, args: string[], stdin?: Buffer | string, maxBytes?: number) =>
    connection.runScript(script, args, { stdin, maxBytes });
  return {
    remote: true,
    async readFile(path, maxBytes) {
      const limit = maxBytes ?? 256 * 1024 * 1024;
      return (await connection.runScript(readScript, [path, maxBytes ? String(maxBytes) : ''], { maxBytes: limit }))
        .stdout;
    },
    async writeFile(path, content) {
      const bytes = Buffer.from(content, 'utf8');
      await run(writeScript, [path, String(bytes.byteLength)], bytes);
    },
    async createFile(path) {
      await run(createScript, [path]);
    },
    async mkdir(path) {
      await run(mkdirScript, [path]);
    },
    async remove(path) {
      await run(removeScript, [path]);
    },
    async rename(source, destination) {
      await run(renameScript, [source, destination]);
    },
    async copy(source, destination) {
      await run(copyScript, [source, destination]);
    },
    async kind(path) {
      const output = (await run(kindScript, [path])).stdout.toString('utf8').trim();
      return output === 'd' ? 'directory' : output === 'f' ? 'file' : undefined;
    },
    async listDirectory(path) {
      return parseEntries((await run(listScript, [path])).stdout.toString('utf8'));
    },
    async listDescendants(path, skipNames) {
      // find exits 1 when some folder cannot be read but still lists the others.
      const result = await connection.runScript(descendantsScript, [path, ...skipNames], { raw: true });
      if (result.exitCode !== 0 && (result.exitCode !== 1 || result.stdout.byteLength === 0)) {
        throw new RemoteCommandError(
          result.stderr.trim().split('\n').slice(-3).join('\n') || `Could not list ${path}.`,
          result.exitCode,
          result.stderr,
        );
      }
      return parseEntries(result.stdout.toString('utf8'));
    },
    async canonicalPath(path, allowMissing) {
      try {
        const output = await run(canonicalScript, [path, allowMissing ? '-m' : '-e']);
        return output.stdout.toString('utf8').replace(/\n$/, '');
      } catch (error) {
        if (error instanceof RemoteCommandError) throw new Error(missingMessage);
        throw error;
      }
    },
  };
}
