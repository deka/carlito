import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { CapturePageRect } from '@shared/capture-types';
import { targetLabel } from './payload';
import { permissionsFor, useAgentStore } from '../agent/useAgentStore';
import { stopAgent } from './agentSend';
import { PermissionPrompt } from './PermissionPrompt';
import { finishCapture, installReviewSelectionListeners, submitBubble } from './reviewController';
import { installStackSync } from './stackSync';
import {
  hasReviewDraft,
  useReviewStore,
  type ReviewBubble,
  type StackedComment,
} from './useReviewStore';

/** Everything review notes draw over the workbench: flash, crosshair, bubble. */
export function ReviewLayer() {
  const capturing = useReviewStore((state) => state.capturing);
  const bubble = useReviewStore((state) => state.bubble);
  const flash = useReviewStore((state) => state.flash);

  useEffect(() => installReviewSelectionListeners(), []);
  useEffect(() => installStackSync(), []);

  return (
    <>
      {flash ? <CaptureFlash key={flash.key} rect={flash.rect} /> : null}
      {capturing ? <CaptureOverlay /> : null}
      {bubble &&
      bubble.rect.height > 0 &&
      !(bubble.target.origin === 'code' && bubble.selectedText) ? (
        // Drawn areas and rendered selections (which lose their highlight to the bubble's focus) get an outline.
        <div className="review-target-outline" style={rectStyle(bubble.rect)} />
      ) : null}
      {bubble ? <Bubble key={bubble.key} bubble={bubble} /> : null}
    </>
  );
}

function rectStyle(rect: CapturePageRect) {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

/** The camera-shutter flash over the area just captured. */
function CaptureFlash({ rect }: { rect: CapturePageRect }) {
  const [done, setDone] = useState(false);
  if (done) return null;
  return (
    <div className="review-flash" style={rectStyle(rect)} onAnimationEnd={() => setDone(true)} />
  );
}

const minArea = 8;

/** The screen-capture crosshair: drag an area, Escape cancels. */
function CaptureOverlay() {
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [current, setCurrent] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      useReviewStore.getState().cancelCapture();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const area =
    start && current
      ? {
          x: Math.min(start.x, current.x),
          y: Math.min(start.y, current.y),
          width: Math.abs(current.x - start.x),
          height: Math.abs(current.y - start.y),
        }
      : null;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      useReviewStore.getState().cancelCapture();
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setStart({ x: event.clientX, y: event.clientY });
    setCurrent({ x: event.clientX, y: event.clientY });
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (start) setCurrent({ x: event.clientX, y: event.clientY });
  };
  const onPointerUp = () => {
    if (!area) return;
    setStart(null);
    setCurrent(null);
    if (area.width < minArea || area.height < minArea) return;
    void finishCapture(area).catch(console.error);
  };

  return (
    <div
      className="review-ui review-capture"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {area ? (
        <div className="review-capture-area" style={rectStyle(area)}>
          <span className="review-capture-size">
            {Math.round(area.width)} × {Math.round(area.height)}
          </span>
        </div>
      ) : (
        <div className="review-capture-hint">
          Drag over the area to comment · <kbd>Esc</kbd> to cancel
        </div>
      )}
    </div>
  );
}

const preferredWidth = 360;
const margin = 10;
const gap = 8;

/** The area the bubble must stay in: the window above the status bar. */
function bubbleBounds(): { width: number; bottom: number } {
  const statusBarTop = document.querySelector('.status-bar')?.getBoundingClientRect().top;
  return { width: window.innerWidth, bottom: statusBarTop ?? window.innerHeight };
}

/** Below the area, else above it, else wherever it fits best; always fully inside the bounds. */
function bubbleLayout(rect: CapturePageRect, height: number) {
  const bounds = bubbleBounds();
  const width = Math.min(preferredWidth, bounds.width - 2 * margin);
  const maxHeight = bounds.bottom - 2 * margin;
  const fitted = Math.min(height, maxHeight);
  const left = Math.min(Math.max(margin, rect.x + 24), bounds.width - width - margin);
  const below = rect.y + rect.height + gap;
  const above = rect.y - fitted - gap;
  let top: number;
  if (below + fitted <= bounds.bottom - margin) top = below;
  else if (above >= margin) top = above;
  else top = bounds.bottom - margin - fitted;
  return { left, top: Math.max(margin, top), width, maxHeight };
}

function Bubble({ bubble }: { bubble: ReviewBubble }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [height, setHeight] = useState(220);
  const [, setWindowSize] = useState(0);
  const { left, top, width, maxHeight } = bubbleLayout(bubble.rect, height);
  const { target } = bubble;

  // Re-place the bubble whenever its height changes (Text/Image switch, image decoded, note grows) or the window resizes.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setHeight(element.scrollHeight);
    const observer = new ResizeObserver(() => setHeight(element.scrollHeight));
    for (const child of element.children) observer.observe(child);
    const onResize = () => setWindowSize(window.innerWidth * 100000 + window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    textareaRef.current?.focus();
    // A press outside closes an empty bubble; one holding a note waits for Enter or Escape.
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current?.contains(event.target as Node)) return;
      if (!hasReviewDraft()) useReviewStore.getState().closeBubble();
    };
    // Escape closes the bubble wherever focus is (note field, Text/Image switch, send button…).
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      useReviewStore.getState().closeBubble();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  const store = useReviewStore.getState();
  const mode = useReviewStore((state) => state.mode);
  const stackSize = useReviewStore((state) => state.stack.length);
  // A sent comment: the bubble shows what the agent said and takes the answer.
  const followed = useReviewStore((state) =>
    bubble.editingId
      ? state.stack.find((comment) => comment.id === bubble.editingId && comment.status)
      : undefined,
  );
  const working = followed?.status === 'sent';
  const canSend = bubble.draft.trim().length > 0 && !working;
  const editing = Boolean(bubble.editingId);
  const action = followed
    ? 'Reply'
    : editing
      ? 'Save'
      : mode === 'multiple'
        ? `Add to stack (${stackSize + 1})`
        : 'Send to the agent';

  return (
    <div
      ref={ref}
      className="review-ui review-bubble"
      style={{ left, top, width, maxHeight }}
      role="dialog"
      aria-label={followed ? 'Comment sent to the agent' : 'Comment for the agent'}
    >
      {followed ? null : (
        <div className="review-mode-switch" role="radiogroup" aria-label="What to send">
          <button
            type="button"
            role="radio"
            aria-checked={!bubble.includeImage}
            className={bubble.includeImage ? '' : 'on'}
            disabled={!target.snippet}
            onClick={() => store.updateBubble({ includeImage: false })}
            title="Send the text of the selection"
          >
            Text
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={bubble.includeImage}
            className={bubble.includeImage ? 'on' : ''}
            disabled={!bubble.imageDataUrl}
            onClick={() => store.updateBubble({ includeImage: true })}
            title="Send a screenshot of the selection"
          >
            Image
          </button>
        </div>
      )}
      <div className="review-thumb">
        {bubble.includeImage && bubble.imageDataUrl ? (
          <img src={bubble.imageDataUrl} alt="" draggable={false} />
        ) : target.snippet ? (
          <pre className="review-thumb-text">
            {target.snippet.split('\n').map((line, index) => (
              <div key={index}>
                {target.startLine ? (
                  <span className="review-sent-line">{target.startLine + index}</span>
                ) : null}
                {line || ' '}
              </div>
            ))}
          </pre>
        ) : (
          <div className="review-thumb-empty" />
        )}
        <div className="review-thumb-caption">
          <span className="review-thumb-label" title={targetLabel(target)}>
            {targetLabel(target)}
          </span>
        </div>
      </div>
      {followed ? <CommentThread comment={followed} /> : null}
      <textarea
        ref={textareaRef}
        className="review-input"
        rows={followed ? 2 : 3}
        disabled={working}
        placeholder={
          working
            ? 'The agent is working on it…'
            : followed
              ? followed.status === 'question'
                ? 'Answer the agent'
                : 'Not quite? Tell the agent'
              : 'What should the agent know or do here?'
        }
        value={bubble.draft}
        onChange={(event) => store.updateBubble({ draft: event.target.value })}
        onKeyDown={(event) => {
          const copyKey =
            (event.ctrlKey || event.metaKey) &&
            !event.shiftKey &&
            !event.altKey &&
            event.key.toLowerCase() === 'c';
          if (copyKey && !bubble.draft && bubble.selectedText) {
            // Review mode grabs focus on every selection: copying it must still work.
            event.preventDefault();
            void navigator.clipboard.writeText(bubble.selectedText).catch(console.error);
            store.closeBubble();
          } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (event.altKey) {
              // Alt+Enter adds a line (a textarea does not do it by itself).
              const textarea = event.currentTarget;
              textarea.setRangeText('\n', textarea.selectionStart, textarea.selectionEnd, 'end');
              store.updateBubble({ draft: textarea.value });
            } else {
              submitBubble();
            }
          }
        }}
      />
      <div className="review-bubble-footer">
        <span>
          <kbd>Alt</kbd>+<kbd>Enter</kbd> new line · <kbd>Esc</kbd> close
        </span>
        <span className="review-bubble-actions">
          {editing ? (
            <button
              type="button"
              className="review-secondary review-danger"
              onClick={() => store.deleteEditedComment()}
            >
              Delete
            </button>
          ) : null}
          {followed?.status === 'question' || followed?.status === 'declined' ? (
            <button
              type="button"
              className="review-secondary"
              title="Nothing more to do on this comment"
              onClick={() => {
                store.setStatus([followed.id], 'resolved');
                store.closeBubble();
              }}
            >
              Done
            </button>
          ) : null}
          {working ? (
            <button type="button" className="review-secondary" onClick={stopAgent}>
              Stop
            </button>
          ) : null}
          <button type="button" className="review-send" disabled={!canSend} onClick={submitBubble}>
            {!editing && mode === 'multiple' ? stackIcon : null}
            {action} <kbd>↵</kbd>
          </button>
        </span>
      </div>
    </div>
  );
}

/** The comment as sent, then what the agent and the user said under it. */
function CommentThread({ comment }: { comment: StackedComment }) {
  const permissions = useAgentStore((state) => state.permissions);
  return (
    <div className="review-thread">
      <div className="review-thread-entry review-thread-user">
        <span className="review-thread-who">You</span>
        <p>{comment.message}</p>
      </div>
      {(comment.thread ?? []).map((reply, index) => (
        <div key={index} className={`review-thread-entry review-thread-${reply.from}`}>
          <span className="review-thread-who">{reply.from === 'agent' ? 'Agent' : 'You'}</span>
          <p>{reply.text}</p>
        </div>
      ))}
      {permissionsFor(permissions, comment.id).map((request) => (
        <PermissionPrompt key={request.requestId} request={request} />
      ))}
      <div className={`review-thread-state review-thread-state-${comment.status ?? 'pending'}`}>
        {threadState(comment)}
      </div>
    </div>
  );
}

function threadState(comment: StackedComment): string {
  if (comment.error) return `Not sent: ${comment.error}`;
  switch (comment.status) {
    case 'sent':
      return 'The agent is working on it…';
    case 'resolved':
      return '✓ Handled';
    case 'question':
      return 'The agent needs your answer';
    case 'declined':
      return '✕ Not applied';
    default:
      return '';
  }
}

const stackIcon = (
  <svg className="review-send-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4.75 6.75a2 2 0 0 1 2-2h8.5a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H10l-3.25 2.75v-2.75a2 2 0 0 1-2-2z" />
    <path d="M19.25 9.75v5.5a2 2 0 0 1-2 2v2.5l-3-2.5h-3.5" />
  </svg>
);
