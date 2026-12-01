/**
 * Rendered-Markdown side of review notes (preview tab and inline rich editor):
 * finds which source lines a selection or a screen area of the rendered page
 * comes from, by matching its text back against the Markdown source.
 */
import type { CapturePageRect } from '@shared/capture-types';
import { isMarkdownPreviewUri, sourceUriFromMarkdownPreviewUri } from '../markdown/previewTabs';
import { activeTabInGroup } from '../store/useEditorStore';
import { locateLines } from './locateLines';
import { workspaceRelativePath } from './reviewPaths';
import type { ReviewTarget } from './useReviewStore';

const visualSelector = 'img, svg, table, canvas, video';
const blockSelector = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, th, td, img';

/** The rendered Markdown view an element belongs to, with its editor group. */
export function markdownViewAt(node: Node | null): { container: HTMLElement; groupId: string } | undefined {
  const element = node instanceof Element ? node : node?.parentElement;
  const container = element?.closest<HTMLElement>('.markdown-preview');
  const groupId = container?.closest<HTMLElement>('[data-group-id]')?.dataset.groupId;
  return container && groupId ? { container, groupId } : undefined;
}

async function markdownSource(groupId: string): Promise<{ path: string; text: string } | undefined> {
  const tab = activeTabInGroup(groupId);
  if (!tab) return undefined;
  const sourceUri = isMarkdownPreviewUri(tab.uri) ? sourceUriFromMarkdownPreviewUri(tab.uri) : tab.uri;
  const { modelText } = await import('./editorTargets');
  const text = (sourceUri ? modelText(sourceUri) : undefined) ?? (await window.api.file.read(tab.path)).content;
  return { path: tab.path, text };
}

/** Rendered text of `container` before `node`: tells repeated passages apart. */
function textBefore(container: HTMLElement, node: Node, offset = 0): string {
  const range = document.createRange();
  range.setStart(container, 0);
  range.setEnd(node, offset);
  return range.toString();
}

/** Text of a fragment, with images replaced by their alt text (`![alt](…)` in the source). */
function fragmentText(root: DocumentFragment | HTMLElement): string {
  const clone = root.cloneNode(true) as DocumentFragment | HTMLElement;
  const images = clone instanceof HTMLImageElement ? [clone] : [...clone.querySelectorAll('img')];
  for (const image of images) image.replaceWith(document.createTextNode(` ${image.alt} `));
  return clone.textContent ?? '';
}

async function targetFromText(
  groupId: string,
  renderedText: string,
  renderedBefore: string,
  visual: boolean,
): Promise<ReviewTarget | undefined> {
  const source = await markdownSource(groupId);
  if (!source) return undefined;
  const lines = locateLines(source.text, renderedText, renderedBefore);
  const snippet = lines
    ? source.text.split(/\r?\n/).slice(lines.startLine - 1, lines.endLine).join('\n')
    : renderedText.trim() || undefined;
  return {
    path: workspaceRelativePath(source.path),
    languageId: 'markdown',
    startLine: lines?.startLine,
    endLine: lines?.endLine,
    snippet,
    origin: 'markdown',
    visual,
  };
}

function clampRect(rect: DOMRect | CapturePageRect, bounds: DOMRect, padding: number): CapturePageRect {
  const left = Math.max(bounds.left, rect.x - padding);
  const top = Math.max(bounds.top, rect.y - padding);
  const right = Math.min(bounds.right, rect.x + rect.width + padding);
  const bottom = Math.min(bounds.bottom, rect.y + rect.height + padding);
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** The current DOM selection inside a rendered Markdown view, as a note target. */
export async function markdownSelectionTarget(): Promise<{ target: ReviewTarget; rect: CapturePageRect; selectedText: string } | undefined> {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  const view = markdownViewAt(range.commonAncestorContainer);
  if (!view) return undefined;
  const fragment = range.cloneContents();
  const visual = fragment.querySelector(visualSelector) !== null;
  const text = fragmentText(fragment);
  if (!text.trim() && !visual) return undefined;
  const before = textBefore(view.container, range.startContainer, range.startOffset);
  const target = await targetFromText(view.groupId, text, before, visual);
  const rect = clampRect(range.getBoundingClientRect(), view.container.getBoundingClientRect(), 6);
  return target && rect.width > 0 && rect.height > 0 ? { target, rect, selectedText: selection.toString() } : undefined;
}

function intersects(a: DOMRect, b: CapturePageRect): boolean {
  return a.right > b.x && a.left < b.x + b.width && a.bottom > b.y && a.top < b.y + b.height;
}

/** The rendered blocks a screen area covers, as a note target. */
export async function markdownAreaTarget(container: HTMLElement, groupId: string, area: CapturePageRect): Promise<ReviewTarget | undefined> {
  const blocks = [...container.querySelectorAll<HTMLElement>(blockSelector)].filter(
    // Innermost blocks only: a <li> holding a <p> would repeat its text.
    (block) => intersects(block.getBoundingClientRect(), area) && !block.querySelector(blockSelector),
  );
  const visual = [...container.querySelectorAll(visualSelector)].some((element) =>
    intersects(element.getBoundingClientRect(), area),
  );
  const text = blocks.map(fragmentText).join('\n');
  const before = blocks.length > 0 ? textBefore(container, blocks[0]) : '';
  return targetFromText(groupId, text, before, visual || blocks.length === 0);
}
