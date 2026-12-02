/**
 * Review notes: decides when a bubble opens (review mode, the annotate
 * shortcut, a screen-area capture) and what it points at. Kept free of static
 * Monaco imports: the app shell installs its listeners at startup.
 */
import type { CapturePageRect } from '@shared/capture-types';
import { markdownAreaTarget, markdownSelectionTarget, markdownViewAt } from './markdownTargets';
import { absolutePath, reanchorFromDisk } from './stackSync';
import { replyToComment, sendComments, sendNow } from './agentSend';
import { hasReviewDraft, isPending, rememberFocus, useReviewStore, type ReviewTarget } from './useReviewStore';

/** Review UI, sidebar, activity and status bars: releasing the mouse there never opens a bubble. */
const ignoredSelector = '.review-ui, .status-bar, .sidebar, .activity-bar';

async function capture(rect: CapturePageRect): Promise<string | null> {
  try {
    return (await window.api.window.capturePage(rect)).dataUrl;
  } catch (error) {
    console.error('Could not capture the selected area', error);
    return null;
  }
}

async function openBubbleFor(
  openedBy: 'shortcut' | 'selection',
  target: ReviewTarget,
  rect: CapturePageRect,
  selectedText = '',
): Promise<void> {
  const imageDataUrl = await capture(rect);
  useReviewStore.getState().openBubble({
    target,
    rect,
    imageDataUrl,
    includeImage: Boolean(imageDataUrl) && target.visual,
    selectedText,
    openedBy,
  });
}

interface Selected {
  target: ReviewTarget;
  rect: CapturePageRect;
  selectedText: string;
  signature: string;
}

/** The current selection (code editor or rendered Markdown) near `element`, if any. */
async function currentSelection(element: Element | null): Promise<Selected | undefined> {
  if (element?.closest('.monaco-editor')) {
    const { editorSelectionTarget, sourceEditorGroupAt } = await import('./editorTargets');
    const groupId = sourceEditorGroupAt(element);
    return groupId ? editorSelectionTarget(groupId) : undefined;
  }
  const selected = await markdownSelectionTarget();
  if (!selected) return undefined;
  const { target, rect, selectedText } = selected;
  return { ...selected, signature: `md:${target.path}:${Math.round(rect.x)},${Math.round(rect.y)}:${selectedText}` };
}

async function openBubbleForSelection(element: Element | null): Promise<boolean> {
  const selected = await currentSelection(element);
  if (!selected) return false;
  await openBubbleFor('shortcut', selected.target, selected.rect, selected.selectedText);
  return true;
}

/** The selection review mode last opened a bubble on: the same one never opens another. */
let lastSignature: string | undefined;

/**
 * The annotate shortcut: a bubble on the current selection, or, without one,
 * the screen-capture crosshair to draw an area.
 */
export async function annotate(): Promise<void> {
  const state = useReviewStore.getState();
  if (state.capturing) return;
  if (state.bubble && hasReviewDraft()) return;
  state.closeBubble();
  if (await openBubbleForSelection(document.activeElement)) return;
  rememberFocus();
  useReviewStore.getState().setCapturing(true);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** The crosshair area was drawn: work out what lies under it, capture it, open the bubble. */
export async function finishCapture(area: CapturePageRect): Promise<void> {
  useReviewStore.getState().setCapturing(false);
  // Let the crosshair overlay disappear so it is not in the screenshot nor under elementFromPoint.
  await nextFrame();
  await nextFrame();
  const element = document.elementFromPoint(area.x + area.width / 2, area.y + area.height / 2);
  let target: ReviewTarget | undefined;
  const markdownView = markdownViewAt(element);
  if (markdownView) {
    target = await markdownAreaTarget(markdownView.container, markdownView.groupId, area);
  } else if (element?.closest('.monaco-editor')) {
    const { editorAreaTarget, sourceEditorGroupAt } = await import('./editorTargets');
    const groupId = sourceEditorGroupAt(element);
    target = groupId ? editorAreaTarget(groupId, area) : undefined;
  }
  // The crosshair only comes from the comment shortcut.
  await openBubbleFor('shortcut', target ?? { origin: 'screen', visual: true }, area);
}

/**
 * In review mode, releasing the mouse after a selection, or Shift after a
 * keyboard selection, opens a bubble on it.
 */
export function installReviewSelectionListeners(): () => void {
  const maybeOpen = (element: Element | null) => {
    const state = useReviewStore.getState();
    if (state.mode === 'off' || state.capturing || hasReviewDraft()) return;
    if (element?.closest(ignoredSelector)) return;
    // After the editor has finished updating its selection for this event.
    setTimeout(() => {
      void currentSelection(element)
        .then(async (selected) => {
          if (selected?.signature === lastSignature) return;
          lastSignature = selected?.signature;
          if (!selected) return;
          const state = useReviewStore.getState();
          if (state.mode === 'off' || state.capturing || hasReviewDraft()) return;
          await openBubbleFor('selection', selected.target, selected.rect, selected.selectedText);
        })
        .catch(console.error);
    }, 0);
  };
  const onMouseUp = (event: MouseEvent) => {
    if (event.button === 0) maybeOpen(event.target instanceof Element ? event.target : null);
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === 'Shift') maybeOpen(document.activeElement);
  };
  document.addEventListener('mouseup', onMouseUp, true);
  document.addEventListener('keyup', onKeyUp, true);
  return () => {
    document.removeEventListener('mouseup', onMouseUp, true);
    document.removeEventListener('keyup', onKeyUp, true);
  };
}

/** Where a bubble goes when its comment has no lines on screen: near the top of the editor area. */
function fallbackRect(): CapturePageRect {
  const box = document.querySelector('.main-area')?.getBoundingClientRect();
  const width = Math.min(360, box?.width ?? 360);
  const x = (box?.left ?? 0) + ((box?.width ?? window.innerWidth) - width) / 2 - 24;
  return { x, y: (box?.top ?? 0) + 40, width, height: 0 };
}

/** Opens a comment's file at its lines and its bubble: to edit a waiting comment, or read and answer the agent under a sent one. */
export async function openStackedComment(id: string): Promise<void> {
  const state = useReviewStore.getState();
  const comment = state.stack.find((candidate) => candidate.id === id);
  if (!comment || state.capturing || hasReviewDraft()) return;
  state.closeBubble();
  const { path, startLine, endLine } = comment.target;
  let rect: CapturePageRect | undefined;
  if (path) {
    const [{ openFileByPath }, { useEditorStore }, { fileUriFromPath }] = await Promise.all([
      import('../editor/openFileByPath'),
      import('../store/useEditorStore'),
      import('../utils/uriUtils'),
    ]);
    const file = absolutePath(path);
    const uri = fileUriFromPath(file);
    try {
      await openFileByPath(file, uri);
    } catch (error) {
      console.error('Could not open the commented file', error);
    }
    if (startLine && endLine && !comment.detached) {
      await nextFrame();
      await nextFrame();
      const { revealLinesRect } = await import('./editorTargets');
      rect = revealLinesRect(useEditorStore.getState().activeGroupId, uri, startLine, endLine);
    }
  }
  useReviewStore.getState().openBubble({
    target: comment.target,
    rect: rect ?? fallbackRect(),
    imageDataUrl: comment.imageDataUrl,
    includeImage: Boolean(comment.imageDataUrl),
    selectedText: '',
    editingId: comment.id,
    // A sent comment's bubble holds the answer to the agent, not the comment.
    draft: comment.status ? '' : comment.message,
  });
}

/** Sends waiting comments (all, or `ids`) to the agent, their lines checked against the files first. */
export async function sendStackedComments(ids?: string[]): Promise<void> {
  const wanted = ids ?? useReviewStore.getState().stack.filter(isPending).map((comment) => comment.id);
  if (wanted.length === 0) return;
  await reanchorFromDisk(wanted).catch(console.error);
  await sendComments(wanted);
}

/** Enter in the bubble: answers the agent under a sent comment, or saves, stacks or sends the comment. */
export function submitBubble(): void {
  const state = useReviewStore.getState();
  const { bubble } = state;
  const followed = bubble?.editingId ? state.stack.find((comment) => comment.id === bubble.editingId && comment.status) : undefined;
  if (followed) {
    const text = bubble?.draft.trim();
    if (!text || followed.status === 'sent') return;
    state.closeBubble();
    void replyToComment(followed.id, text);
    return;
  }
  sendNow(state.submitBubble());
}
