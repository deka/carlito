/**
 * Maps rendered Markdown text back to the source lines it came from. Pure, so
 * it can be exercised without the app.
 */

/** Lower-case text without Markdown syntax, link targets, HTML tags or whitespace. */
export function normalizeMarkdownText(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\]\([^)]*\)/g, '')
    .replace(/[#*_`>[\]()!|~:\-+\\\s]/g, '')
    .toLowerCase();
}

function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  for (let index = haystack.indexOf(needle); index >= 0; index = haystack.indexOf(needle, index + 1)) {
    found.push(index);
  }
  return found;
}

function nearest(candidates: number[], expected: number): number | undefined {
  let best: number | undefined;
  for (const candidate of candidates) {
    if (best === undefined || Math.abs(candidate - expected) < Math.abs(best - expected)) best = candidate;
  }
  return best;
}

const anchorLength = 24;

/**
 * The 1-based source lines `rendered` was produced from. `renderedBefore` is the
 * rendered text preceding it in the page: among repeated matches, the one at the
 * closest position wins.
 */
export function locateLines(
  source: string,
  rendered: string,
  renderedBefore = '',
): { startLine: number; endLine: number } | undefined {
  const needle = normalizeMarkdownText(rendered);
  if (!needle) return undefined;
  // The whole source, normalized, with the line each character comes from.
  let text = '';
  const lineOf: number[] = [];
  source.split(/\r?\n/).forEach((line, index) => {
    const normalized = normalizeMarkdownText(line);
    text += normalized;
    for (let i = 0; i < normalized.length; i++) lineOf.push(index);
  });
  const expected = normalizeMarkdownText(renderedBefore).length;

  let start = nearest(occurrences(text, needle), expected);
  let end = start === undefined ? undefined : start + needle.length - 1;
  if (start === undefined) {
    // Rendering changed something in the middle (inline HTML, entities…): match both ends.
    const head = needle.slice(0, anchorLength);
    const tail = needle.slice(-anchorLength);
    start = nearest(occurrences(text, head), expected);
    if (start === undefined) return undefined;
    const tailAt = text.indexOf(tail, start);
    end = tailAt >= 0 ? tailAt + tail.length - 1 : start + head.length - 1;
  }
  return { startLine: lineOf[start] + 1, endLine: lineOf[end ?? start] + 1 };
}
