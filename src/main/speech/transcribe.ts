import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CarloSpeechConfig } from '@shared/app-config';
import { userPathReady } from '../user-path';

const timeoutMs = 120_000;

/** `~/m` and `--model=~/m` → `/home/me/m`: the program is not run through a shell. */
function expandHome(value: string): string {
  return value.replace(/^((?:--?[\w-]+=)?)~(?=\/|$)/, (_match, flag: string) => `${flag}${homedir()}`);
}

/** The WAV path goes where `{file}` is, else after the other arguments. */
export function speechArgs(args: string[], file: string): string[] {
  const expanded = args.map(expandHome);
  return expanded.some((arg) => arg.includes('{file}'))
    ? expanded.map((arg) => arg.replaceAll('{file}', file))
    : [...expanded, file];
}

/** Plain text, or JSON lines with a `text` field (sherpa-onnx prints one per file). */
export function parseSpeechOutput(stdout: string): string {
  const parts = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (!line.startsWith('{')) return line;
      try {
        const parsed = JSON.parse(line) as { text?: unknown };
        return typeof parsed.text === 'string' ? parsed.text.trim() : line;
      } catch {
        return line;
      }
    });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function lastLine(text: string): string {
  return text.trim().split(/\r?\n/).pop()?.trim() ?? '';
}

/**
 * Runs the configured program on the WAV bytes and returns the recognized text.
 * `signal` kills the program (the window went away).
 */
export async function transcribe(
  config: CarloSpeechConfig,
  wav: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  await userPathReady();
  const dir = await mkdtemp(join(tmpdir(), 'carlito-speech-'));
  try {
    const file = join(dir, 'comment.wav');
    await writeFile(file, wav);
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(expandHome(config.command), speechArgs(config.args, file), {
        stdio: ['ignore', 'pipe', 'pipe'],
        signal,
      });
      const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        // Model loaders can be chatty; only the end says what went wrong.
        err = (err + chunk).slice(-4000);
      });
      child.once('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(
          new Error(
            error.code === 'ENOENT' ? `${config.command} not found` : error.message,
          ),
        );
      });
      child.once('close', (code, killedBy) => {
        clearTimeout(timer);
        if (code === 0) resolve(out);
        else if (killedBy) reject(new Error(`${config.command} stopped (${killedBy})`));
        else reject(new Error(lastLine(err) || `${config.command} exited with code ${code}`));
      });
    });
    return parseSpeechOutput(stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
