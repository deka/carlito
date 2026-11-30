import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { escapeRegExp } from '@shared/search-replace';
import { usePreviewFindStore } from '../../preview/previewFindStore';

const matchHighlight = 'carlo-preview-find';
const currentHighlight = 'carlo-preview-find-current';
const maxMatches = 2000;

interface Props {
  groupId: string;
}

/** The scrollable rendered Markdown of the bar's group (side preview or rich editor). */
function findScope(bar: HTMLElement | null): HTMLElement | null {
  return bar?.closest('.editor-group')?.querySelector<HTMLElement>('.markdown-preview-content') ?? null;
}

const blockSelector = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, dt, dd, figcaption, div';

/**
 * Case-insensitive matches over the scope's text, capped at `maxMatches`. Text
 * nodes of one block are searched as one string so a match may span inline
 * formatting (`foo **bar**`); blocks are separated by a newline, which the
 * single-line query never contains, so no match straddles two paragraphs.
 */
function findRanges(scope: HTMLElement, query: string): Range[] {
  if (!query) return [];
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  let block: Element | null | undefined;
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const nodeBlock = node.parentElement?.closest(blockSelector) ?? null;
    if (block !== undefined && nodeBlock !== block) text += '\n';
    block = nodeBlock;
    nodes.push(node as Text);
    starts.push(text.length);
    text += (node as Text).data;
  }

  // A case-insensitive regex keeps offsets aligned with the text (lowercasing can change lengths).
  const pattern = new RegExp(escapeRegExp(query), 'giu');
  const ranges: Range[] = [];
  let nodeIndex = 0;
  const locate = (offset: number, isEnd: boolean): [Text, number] => {
    // Offsets only grow, so the node cursor only moves forward.
    while (
      nodeIndex < nodes.length - 1 &&
      (isEnd ? starts[nodeIndex + 1]! < offset : starts[nodeIndex + 1]! <= offset)
    ) {
      nodeIndex += 1;
    }
    return [nodes[nodeIndex]!, offset - starts[nodeIndex]!];
  };
  for (const match of text.matchAll(pattern)) {
    if (ranges.length >= maxMatches || match[0].length === 0) break;
    const range = document.createRange();
    range.setStart(...locate(match.index, false));
    range.setEnd(...locate(match.index + match[0].length, true));
    ranges.push(range);
  }
  return ranges;
}

function revealRange(scope: HTMLElement, range: Range): void {
  const rect = range.getBoundingClientRect();
  const bounds = scope.getBoundingClientRect();
  if (rect.top >= bounds.top + 40 && rect.bottom <= bounds.bottom - 16) return;
  // Scroll only the preview: scrollIntoView would also shift overflow-hidden ancestors.
  scope.scrollTop += rect.top - bounds.top - scope.clientHeight / 3;
}

function selectionText(scope: HTMLElement | null): string {
  const selection = window.getSelection();
  if (!scope || !selection || selection.isCollapsed || !scope.contains(selection.anchorNode)) return '';
  const text = selection.toString();
  return text.includes('\n') ? '' : text;
}

/** Find bar over rendered Markdown: highlights matches with the CSS Custom Highlight API (no DOM changes). */
export function PreviewFindBar({ groupId }: Props) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Range[]>([]);
  const [index, setIndex] = useState(0);
  const [contentVersion, setContentVersion] = useState(0);
  /** Scroll to the current match only after a user action, not on every content edit. */
  const revealPending = useRef(true);
  const focusRequest = usePreviewFindStore((state) => state.focusRequest);
  const step = usePreviewFindStore((state) => state.step);

  // Ctrl+F (again): seed from the preview selection, then focus and select the query.
  useLayoutEffect(() => {
    const seed = selectionText(findScope(barRef.current));
    if (seed) setQuery(seed);
    revealPending.current = true;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  // Re-search when the rendered content changes (live preview, rich editing).
  // Observe the whole group, not the content element: the preview may replace it
  // (render error, source reopened) while the bar stays open.
  useEffect(() => {
    const bar = barRef.current;
    const group = bar?.closest('.editor-group');
    if (!bar || !group) return;
    let frame = 0;
    const observer = new MutationObserver((records) => {
      // The bar's own updates (match count) are not content changes.
      if (records.every((record) => bar.contains(record.target))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setContentVersion((version) => version + 1));
    });
    observer.observe(group, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const scope = findScope(barRef.current);
    const next = scope ? findRanges(scope, query) : [];
    setMatches(next);
    setIndex((current) => (current < next.length ? current : 0));
  }, [query, contentVersion]);

  useEffect(() => {
    if (matches.length === 0) {
      CSS.highlights.delete(matchHighlight);
      CSS.highlights.delete(currentHighlight);
      return;
    }
    const current = matches[index] ?? matches[0]!;
    CSS.highlights.set(matchHighlight, new Highlight(...matches));
    CSS.highlights.set(currentHighlight, new Highlight(current));
    const scope = findScope(barRef.current);
    if (scope && revealPending.current) {
      revealPending.current = false;
      revealRange(scope, current);
    }
  }, [matches, index]);

  useEffect(
    () => () => {
      CSS.highlights.delete(matchHighlight);
      CSS.highlights.delete(currentHighlight);
    },
    [],
  );

  function move(direction: 1 | -1): void {
    if (matches.length === 0) return;
    revealPending.current = true;
    setIndex((current) => (current + direction + matches.length) % matches.length);
  }

  // F3 / Shift+F3 from anywhere in the group.
  const lastStep = useRef(step.seq);
  useEffect(() => {
    if (step.seq === lastStep.current) return;
    lastStep.current = step.seq;
    move(step.direction);
  }, [step]);

  function close(): void {
    const scope = findScope(barRef.current);
    usePreviewFindStore.getState().close();
    // Back to the document: the rich editor, else the preview overlay, else the
    // side preview's content (focusable for that reason).
    const target =
      scope?.querySelector<HTMLElement>('.ProseMirror') ?? scope?.closest<HTMLElement>('.preview-overlay') ?? scope;
    target?.focus({ preventScroll: true });
  }

  const status = query ? (matches.length ? `${index + 1} of ${matches.length}` : 'No results') : '';

  return (
    <div className="preview-find-bar" ref={barRef} data-group-id={groupId}>
      <input
        ref={inputRef}
        type="text"
        placeholder="Find"
        aria-label="Find in preview"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          revealPending.current = true;
          setQuery(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
        }}
      />
      <span className={`preview-find-status ${query && !matches.length ? 'empty' : ''}`}>{status}</span>
      <button type="button" title="Previous Match (Shift+Enter)" aria-label="Previous Match" onClick={() => move(-1)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 10 4-4 4 4" /></svg>
      </button>
      <button type="button" title="Next Match (Enter)" aria-label="Next Match" onClick={() => move(1)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      <button type="button" title="Close (Escape)" aria-label="Close" onClick={close}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 5 6 6M11 5l-6 6" /></svg>
      </button>
    </div>
  );
}
