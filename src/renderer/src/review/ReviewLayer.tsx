import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CapturePageRect } from '@shared/capture-types';
import { payloadObject, promptText, targetLabel } from './payload';
import { finishCapture, installReviewSelectionListeners } from './reviewController';
import { installStackSync } from './stackSync';
import { hasReviewDraft, useReviewStore, type ReviewBubble, type SentBatch } from './useReviewStore';

/** Everything review notes draw over the workbench: flash, crosshair, bubble, sent preview. */
export function ReviewLayer() {
  const capturing = useReviewStore((state) => state.capturing);
  const bubble = useReviewStore((state) => state.bubble);
  const flash = useReviewStore((state) => state.flash);
  const sent = useReviewStore((state) => state.sent);

  useEffect(() => installReviewSelectionListeners(), []);
  useEffect(() => installStackSync(), []);

  return (
    <>
      {flash ? <CaptureFlash key={flash.key} rect={flash.rect} /> : null}
      {capturing ? <CaptureOverlay /> : null}
      {bubble && bubble.rect.height > 0 && !(bubble.target.origin === 'code' && bubble.selectedText) ? (
        // Drawn areas and rendered selections (which lose their highlight to the bubble's focus) get an outline.
        <div className="review-target-outline" style={rectStyle(bubble.rect)} />
      ) : null}
      {bubble ? <Bubble key={bubble.key} bubble={bubble} /> : null}
      {sent ? <SentPreview batch={sent} /> : null}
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
  return <div className="review-flash" style={rectStyle(rect)} onAnimationEnd={() => setDone(true)} />;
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
  const canSend = bubble.draft.trim().length > 0;
  const editing = Boolean(bubble.editingId);
  const action = editing ? 'Save' : mode === 'multiple' ? `Add to stack (${stackSize + 1})` : 'Send to Claude';

  return (
    <div
      ref={ref}
      className="review-ui review-bubble"
      style={{ left, top, width, maxHeight }}
      role="dialog"
      aria-label="Comment for Claude"
    >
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
      <div className="review-thumb">
        {bubble.includeImage && bubble.imageDataUrl ? (
          <img src={bubble.imageDataUrl} alt="" draggable={false} />
        ) : target.snippet ? (
          <pre className="review-thumb-text">
            {target.snippet.split('\n').map((line, index) => (
              <div key={index}>
                {target.startLine ? <span className="review-sent-line">{target.startLine + index}</span> : null}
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
      <textarea
        ref={textareaRef}
        className="review-input"
        rows={3}
        placeholder="What should Claude know or do here?"
        value={bubble.draft}
        onChange={(event) => store.updateBubble({ draft: event.target.value })}
        onKeyDown={(event) => {
          const copyKey = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'c';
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
              store.submitBubble();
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
            <button type="button" className="review-secondary review-danger" onClick={() => store.deleteEditedComment()}>
              Delete
            </button>
          ) : null}
          <button type="button" className="review-send" disabled={!canSend} onClick={() => store.submitBubble()}>
            {!editing && mode === 'multiple' ? stackIcon : null}
            {action} <kbd>↵</kbd>
          </button>
        </span>
      </div>
    </div>
  );
}

const stackIcon = (
  <svg className="review-send-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4.75 6.75a2 2 0 0 1 2-2h8.5a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H10l-3.25 2.75v-2.75a2 2 0 0 1-2-2z" />
    <path d="M19.25 9.75v5.5a2 2 0 0 1-2 2v2.5l-3-2.5h-3.5" />
  </svg>
);

/** Prototype stand-in for sending: the raw data Claude would receive. */
function SentPreview({ batch }: { batch: SentBatch }) {
  const [copied, setCopied] = useState<string | null>(null);
  const close = () => useReviewStore.getState().closeSent();
  const payload = payloadObject(batch);
  const json = JSON.stringify(payload, null, 2);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const copy = (label: string, text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopied(label))
      .catch(console.error);
  };

  const count = batch.comments.length;
  return (
    <div className="review-ui review-sent-backdrop" onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div className="review-sent" role="dialog" aria-label="What Claude would receive">
        <header className="review-sent-header">
          <span className="review-sent-title">
            What Claude would receive · {count} comment{count === 1 ? '' : 's'}
          </span>
          <span className="review-sent-badge">Prototype · nothing was sent</span>
        </header>
        <div className="review-sent-body">
          <pre className="review-sent-json">{json}</pre>
          {payload.images.length > 0 ? (
            <div className="review-sent-images">
              {payloadObject(batch, true).images.map((image) => (
                <figure key={image.id}>
                  <img src={image.data} alt="" />
                  <figcaption>{image.id}</figcaption>
                </figure>
              ))}
            </div>
          ) : null}
        </div>
        <footer className="review-sent-footer">
          {batch.fromStack ? (
            <button type="button" className="review-secondary" onClick={() => useReviewStore.getState().restoreSent()}>
              Undo · put back in the stack
            </button>
          ) : null}
          <span className="review-sent-spacer" />
          <button type="button" className="review-secondary" onClick={() => copy('prompt', promptText(batch))}>
            {copied === 'prompt' ? 'Copied' : 'Copy prompt'}
          </button>
          <button type="button" className="review-secondary" onClick={() => copy('json', JSON.stringify(payloadObject(batch, true), null, 2))}>
            {copied === 'json' ? 'Copied' : 'Copy JSON'}
          </button>
          <button type="button" className="review-send" onClick={close} autoFocus>
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}
