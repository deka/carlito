/**
 * Finds where a commented snippet now lives in a file, so a stacked comment
 * follows its code across edits made outside the editor and restarts. Pure:
 * no Monaco, no store.
 */

const normalizeLine = (line: string): string => line.trimEnd();

/**
 * The 1-based line where `snippet` starts in `lines`, the occurrence nearest
 * `nearLine` when there are several, or undefined when the snippet is gone.
 * Trailing whitespace is ignored; blank snippets never match.
 */
export function findSnippet(lines: readonly string[], snippet: string, nearLine: number): number | undefined {
  const wanted = snippet.split('\n').map(normalizeLine);
  if (!wanted.some((line) => line.trim())) return undefined;
  let best: number | undefined;
  for (let start = 0; start + wanted.length <= lines.length; start++) {
    let matches = true;
    for (let offset = 0; offset < wanted.length; offset++) {
      if (normalizeLine(lines[start + offset]!) !== wanted[offset]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;
    const line = start + 1;
    if (best === undefined || Math.abs(line - nearLine) < Math.abs(best - nearLine)) best = line;
  }
  return best;
}
