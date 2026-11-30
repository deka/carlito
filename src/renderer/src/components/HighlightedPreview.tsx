import type { WorkspaceSearchMatch } from '@shared/file-types';

/** Characters kept before the match so long (minified) lines still show it. */
const leadingContext = 26;

interface HighlightedPreviewProps {
  result: WorkspaceSearchMatch;
  /** When set, shows the match struck through followed by its replacement. */
  replacement?: string | null;
}

export function HighlightedPreview({ result, replacement }: HighlightedPreviewProps) {
  const start = result.matchStart - result.previewStart;
  const end = result.matchEnd - result.previewStart;
  let before = result.preview.slice(0, start);
  if (result.previewStart === 0) before = before.trimStart();
  if (before.length > leadingContext || result.previewStart > 0) before = `…${before.slice(-leadingContext)}`;
  const matched = result.preview.slice(start, end);
  const after = result.preview.slice(end, end + 240);
  return (
    <span className="search-preview">
      {before}
      {replacement === undefined || replacement === null ? (
        <mark>{matched}</mark>
      ) : (
        <>
          <del>{matched}</del>
          <ins>{replacement}</ins>
        </>
      )}
      {after}
    </span>
  );
}
