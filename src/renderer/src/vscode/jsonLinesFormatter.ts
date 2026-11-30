import * as monaco from '@codingame/monaco-vscode-editor-api';
import { compactJsonLine } from '../editor/jsonLines';

/**
 * Format Document for JSON Lines, which has no language server: each record is
 * compacted on its own line. Pretty-printing would spread a record over several
 * lines and break the format.
 */
export function registerJsonLinesFormatter(): void {
  monaco.languages.registerDocumentFormattingEditProvider(
    [{ language: 'jsonl' }, { pattern: '**/*.{jsonl,ndjson}' }],
    {
      displayName: 'JSON Lines',
      provideDocumentFormattingEdits(model) {
        const edits: monaco.languages.TextEdit[] = [];
        for (let lineNumber = 1; lineNumber <= model.getLineCount(); lineNumber += 1) {
          const line = model.getLineContent(lineNumber);
          const compact = compactJsonLine(line);
          if (compact === undefined || compact === line) continue;
          edits.push({
            range: new monaco.Range(lineNumber, 1, lineNumber, line.length + 1),
            text: compact,
          });
        }
        return edits;
      },
    },
  );
}
