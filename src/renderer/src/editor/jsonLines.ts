const JSON_WHITESPACE = new Set([' ', '\t', '\r', '\n']);

/**
 * One JSON Lines record, compacted: whitespace outside strings is dropped and
 * nothing else changes (numbers, escapes and key order are kept as written, so
 * `1.0` or a 20-digit integer survive). Undefined when the line is not valid
 * JSON: it is not ours to rewrite.
 */
export function compactJsonLine(line: string): string | undefined {
  try {
    JSON.parse(line);
  } catch {
    return undefined;
  }

  let compact = '';
  let inString = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (inString) {
      compact += char;
      if (char === '\\') {
        index += 1;
        compact += line[index];
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
      compact += char;
    } else if (!JSON_WHITESPACE.has(char)) {
      compact += char;
    }
  }
  return compact;
}
