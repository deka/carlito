import { execFile, type ExecFileException } from 'node:child_process';
import { join } from 'node:path';
import type { GitActionResult, GitPullResult } from '@shared/file-types';
import type { SshConnection } from '../remote/ssh-connection';
import { pathExists } from './file-operations';

const MAX_BUFFER = 20 * 1024 * 1024;
const ACTION_TIMEOUT_MS = 120_000;

/*
 * A repository's own config (.git/config, .git/info/attributes) comes with the
 * folder, so it can be attacker-written (an extracted archive, a committed
 * bare-repository layout). Several settings make git run commands from it:
 * core.fsmonitor, hooks such as post-index-change, and filter drivers. Every
 * call overrides those through command-scope config, which outranks the
 * repository's.
 */

/** Applied to every git call, including the explicit actions. */
const SAFE_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ['core.fsmonitor', 'false'],
  // Never treat a directory laid out as a bare repository (e.g. committed in a
  // clone) as the repository to run in, unless named explicitly.
  ['safe.bareRepository', 'explicit'],
];

/** Applied to the automatic read-only queries (tree decorations, gutter, status bar). */
const READ_ONLY_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ...SAFE_CONFIG,
  ['core.hooksPath', '/dev/null'],
];

/** Read-only commands that never run filter drivers, so they skip the filter lookup. */
const FILTER_FREE_COMMANDS = new Set([
  'rev-parse',
  'symbolic-ref',
  'for-each-ref',
  'ls-files',
  'show',
]);

/** Config scopes the user controls; anything else (local, worktree) comes with the repository. */
const TRUSTED_SCOPES = new Set(['system', 'global', 'command']);

/** A failed git run: its exit code (null when killed or never started) and output. */
export class GitRunError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stdout: string,
    readonly stderr: string,
    readonly timedOut = false,
  ) {
    super(message);
  }
}

export interface GitRunOptions {
  /** Command-scope config (`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`), outranking the repository's. */
  config: ReadonlyArray<readonly [string, string]>;
  env?: Record<string, string>;
  /** Local runs have no limit by default; remote ones use the connection's. */
  timeoutMs?: number;
}

export interface GitRunOutput {
  stdout: Buffer;
  stderr: string;
}

/**
 * Where git runs: this machine, or the SSH host of a remote window. Resolves
 * with its output on exit code 0, rejects with a GitRunError otherwise.
 */
export interface GitRunner {
  readonly remote: boolean;
  run(args: string[], cwd: string, options: GitRunOptions): Promise<GitRunOutput>;
  /** Whether `path` exists on the disk git runs against. */
  exists(path: string): Promise<boolean>;
}

/**
 * Environment entries passing `entries` as command-scope config, appended
 * after the `baseCount` GIT_CONFIG_COUNT entries already set. Unlike `-c`,
 * keys are never split on `=`, so a filter name containing one cannot inject
 * another key.
 */
function configEnv(
  entries: ReadonlyArray<readonly [string, string]>,
  baseCount: string | undefined,
): Record<string, string> {
  const env: Record<string, string> = {};
  let count = Number.parseInt(baseCount ?? '0', 10);
  if (!Number.isInteger(count) || count < 0) count = 0;
  for (const [key, value] of entries) {
    env[`GIT_CONFIG_KEY_${count}`] = key;
    env[`GIT_CONFIG_VALUE_${count}`] = value;
    count += 1;
  }
  env.GIT_CONFIG_COUNT = String(count);
  return env;
}

function outputText(value: unknown): string {
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return typeof value === 'string' ? value : '';
}

export const localGit: GitRunner = {
  remote: false,
  run(args, cwd, { config, env, timeoutMs }) {
    return new Promise((resolve, reject) => {
      execFile(
        'git',
        args,
        {
          cwd,
          encoding: 'buffer',
          maxBuffer: MAX_BUFFER,
          timeout: timeoutMs ?? 0,
          env: { ...process.env, ...env, ...configEnv(config, process.env.GIT_CONFIG_COUNT) },
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({ stdout, stderr: outputText(stderr) });
            return;
          }
          const failure: ExecFileException = error;
          reject(
            new GitRunError(
              failure.message,
              typeof failure.code === 'number' ? failure.code : null,
              outputText(stdout),
              outputText(stderr),
              failure.killed === true,
            ),
          );
        },
      );
    });
  },
  exists: pathExists,
};

/** `$1` is the folder to run in; the rest are git's arguments. */
const remoteGitScript = 'cd -- "$1" || exit 128\nshift\nexec git "$@"';
const remoteExistsScript = 'if [ -e "$1" ] || [ -L "$1" ]; then echo y; fi';

/**
 * Runs git on the SSH host of a remote window. The overrides start at
 * GIT_CONFIG_COUNT 0: whatever the host's environment sets is unknown here,
 * and the overrides must apply regardless.
 */
export function remoteGit(connection: SshConnection): GitRunner {
  return {
    remote: true,
    async run(args, cwd, { config, env, timeoutMs }) {
      let result;
      try {
        result = await connection.runScript(remoteGitScript, [cwd, ...args], {
          env: { ...env, ...configEnv(config, undefined) },
          timeoutMs,
          maxBytes: MAX_BUFFER,
          raw: true,
        });
      } catch (error) {
        throw new GitRunError(error instanceof Error ? error.message : String(error), null, '', '');
      }
      if (result.exitCode === 0) return { stdout: result.stdout, stderr: result.stderr };
      const stderr = result.stderr;
      // 255 is ssh's own failure (connection lost), not git's.
      const message =
        result.exitCode === 255
          ? stderr.trim().split('\n').slice(-4).join('\n') || `Lost the connection to ${connection.host}.`
          : stderr.trim() || `git failed on ${connection.host} (exit ${result.exitCode}).`;
      throw new GitRunError(message, result.exitCode, result.stdout.toString('utf8'), stderr);
    },
    async exists(path) {
      const result = await connection.runScript(remoteExistsScript, [path]);
      return result.stdout.toString('utf8').trim() === 'y';
    },
  };
}

/**
 * Overrides that disable every filter driver the repository itself defines
 * (`filter.<name>.clean/smudge/process`); `git status` would otherwise run
 * them on files whose stat data is stale. Drivers set only in the user's own
 * config (git-lfs, …) are kept. Throws if the config cannot be read, so the
 * caller never runs git without the overrides.
 */
async function repositoryFilterOverrides(git: GitRunner, cwd: string): Promise<Array<[string, string]>> {
  let stdout: string;
  try {
    stdout = (
      await git.run(['config', '--show-scope', '-z', '--get-regexp', '^filter\\.'], cwd, {
        config: READ_ONLY_CONFIG,
      })
    ).stdout.toString('utf8');
  } catch (error) {
    // Exit code 1 means no matching key.
    if (error instanceof GitRunError && error.exitCode === 1) return [];
    throw error;
  }
  const names = new Set<string>();
  // Entries are `scope\0key\nvalue\0`.
  const fields = stdout.split('\0');
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const scope = fields[index]!;
    const key = fields[index + 1]!.split('\n', 1)[0]!;
    const lastDot = key.lastIndexOf('.');
    // `filter..clean` is valid: a driver may be named with the empty string.
    if (TRUSTED_SCOPES.has(scope) || lastDot < 'filter.'.length) continue;
    names.add(key.slice('filter.'.length, lastDot));
  }
  return [...names].flatMap((name): Array<[string, string]> => [
    [`filter.${name}.clean`, ''],
    [`filter.${name}.smudge`, ''],
    [`filter.${name}.process`, ''],
    [`filter.${name}.required`, 'false'],
  ]);
}

/**
 * Run a git command and return stdout with trailing whitespace trimmed.
 */
export async function gitExec(git: GitRunner, args: string[], cwd: string): Promise<string> {
  return (await gitExecRaw(git, args, cwd)).trimEnd();
}

/**
 * Run a read-only git command and return stdout as-is (untrimmed). Hardened
 * against the repository's own config: no fsmonitor, hooks or repository
 * filter drivers, and no optional index writes.
 */
export async function gitExecRaw(git: GitRunner, args: string[], cwd: string): Promise<string> {
  return (await gitExecBytes(git, args, cwd)).toString('utf8');
}

/** Like gitExecRaw, but keeps stdout as bytes (e.g. `git show` of a binary file). */
export async function gitExecBytes(git: GitRunner, args: string[], cwd: string): Promise<Buffer> {
  const filters = FILTER_FREE_COMMANDS.has(args[0] ?? '')
    ? []
    : await repositoryFilterOverrides(git, cwd);
  // A populated submodule has its own config (filters included) that the
  // overrides above do not cover, and checking whether its work tree is dirty
  // runs `git status` inside it. Commits recorded for submodules still show.
  const safeArgs =
    args[0] === 'status' ? ['status', '--ignore-submodules=dirty', ...args.slice(1)] : args;
  const { stdout } = await git.run(safeArgs, cwd, {
    config: [...READ_ONLY_CONFIG, ...filters],
    // No optional index writes (and so no hooks they would trigger), and no
    // on-demand fetch of missing objects in a partial clone, which would run
    // the repository's remote.<name>.uploadpack or a transport command.
    env: { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' },
  });
  return stdout;
}

/**
 * Run a git command that changes the repository and report its outcome instead
 * of throwing. Never prompts for credentials or opens an editor; fails instead
 * so the UI can show the error.
 */
export async function gitAction(
  git: GitRunner,
  args: string[],
  cwd: string,
  label: string,
): Promise<GitActionResult> {
  try {
    const { stdout, stderr } = await git.run(args, cwd, {
      // Hooks and filters stay on here: these run only when the user asks
      // (stage, commit, pull, push), and pre-commit hooks or git-lfs are expected.
      config: SAFE_CONFIG,
      env: { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' },
      timeoutMs: ACTION_TIMEOUT_MS,
    });
    return { ok: true, output: stdout.toString('utf8').trim() || stderr.trim() };
  } catch (error) {
    if (!(error instanceof GitRunError)) {
      return { ok: false, output: error instanceof Error ? error.message : String(error) };
    }
    if (error.timedOut) return { ok: false, output: `${label} timed out.` };
    return { ok: false, output: error.stderr.trim() || error.stdout.trim() || error.message };
  }
}

/** Non-interactive fast-forward-only `git pull`. */
export function gitPull(git: GitRunner, cwd: string): Promise<GitPullResult> {
  return gitAction(git, ['pull', '--ff-only', '--no-edit'], cwd, 'git pull');
}

/** Non-interactive `git push` of the current branch to its configured upstream. */
export function gitPush(git: GitRunner, cwd: string): Promise<GitActionResult> {
  return gitAction(git, ['push'], cwd, 'git push');
}

/** Stage the given paths, including deletions. Paths are never read as pathspec patterns. */
export function gitStage(git: GitRunner, gitRoot: string, paths: string[]): Promise<GitActionResult> {
  return gitAction(git, ['--literal-pathspecs', 'add', '-A', '--', ...paths], gitRoot, 'git add');
}

/**
 * Remove the given paths from the index, keeping the work tree. Without any
 * commit yet there is no HEAD to reset to, so the entries are dropped from the
 * index instead (`--cached` never touches the work tree, so `-f` is safe).
 */
export async function gitUnstage(git: GitRunner, gitRoot: string, paths: string[]): Promise<GitActionResult> {
  let hasHead = true;
  try {
    await gitExec(git, ['rev-parse', '--verify', '--quiet', 'HEAD'], gitRoot);
  } catch {
    hasHead = false;
  }
  const args = hasHead
    ? ['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...paths]
    : [
        '--literal-pathspecs',
        'rm',
        '-r',
        '-q',
        '-f',
        '--cached',
        '--ignore-unmatch',
        '--',
        ...paths,
      ];
  return gitAction(git, args, gitRoot, 'git reset');
}

/**
 * Throw away the work-tree changes of the given paths, keeping what is staged:
 * files known to the index are restored from it, untracked files are deleted.
 * Ignored files are never touched (`git clean` without `-x`).
 */
export async function gitDiscard(git: GitRunner, gitRoot: string, paths: string[]): Promise<GitActionResult> {
  let tracked: Set<string>;
  try {
    const listed = await gitExecRaw(git, ['--literal-pathspecs', 'ls-files', '-z', '--full-name', '--', ...paths], gitRoot);
    tracked = new Set(listed.split('\0').filter(Boolean).map((path) => join(gitRoot, path)));
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
  const trackedPaths = paths.filter((path) => tracked.has(path));
  const untrackedPaths = paths.filter((path) => !tracked.has(path));
  const outputs: string[] = [];
  if (trackedPaths.length > 0) {
    const result = await gitAction(git, ['--literal-pathspecs', 'checkout', '-q', '--', ...trackedPaths], gitRoot, 'git checkout');
    if (!result.ok) return result;
    if (result.output) outputs.push(result.output);
  }
  if (untrackedPaths.length > 0) {
    const result = await gitAction(git, ['--literal-pathspecs', 'clean', '-f', '-q', '--', ...untrackedPaths], gitRoot, 'git clean');
    if (!result.ok) return result;
    if (result.output) outputs.push(result.output);
  }
  return { ok: true, output: outputs.join('\n') };
}

/** Commit the index with the given message (passed as an argument, never through a shell). */
export function gitCommit(git: GitRunner, gitRoot: string, message: string): Promise<GitActionResult> {
  return gitAction(git, ['commit', '-m', message], gitRoot, 'git commit');
}
