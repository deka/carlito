import { create } from 'zustand';
import type { CapturePageRect } from '@shared/capture-types';

/** Where a review note points: a file and line range, or just an area of the screen. */
export interface ReviewTarget {
  /** Workspace-relative path, or undefined for a screen area outside any file (terminal, panel…). */
  path?: string;
  languageId?: string;
  startLine?: number;
  endLine?: number;
  /** Source text of the lines the note covers. */
  snippet?: string;
  /** Where the selection was made, shown to the user. */
  origin: 'code' | 'markdown' | 'screen';
  /** The area holds something visual (image, table, diagram): attach the capture by default. */
  visual: boolean;
}

/**
 * - `off`: selections do nothing; the annotate shortcut still opens a bubble that sends at once.
 * - `single`: every selection opens a bubble; Enter sends that comment at once.
 * - `multiple`: every selection opens a bubble; Enter adds the comment to the stack.
 */
export type ReviewMode = 'off' | 'single' | 'multiple';

/**
 * Where a comment is with the agent. Unset: waiting to be sent.
 * - `sent`: in a turn the agent is running.
 * - `resolved`: applied (or the turn ended without a word about it).
 * - `question`: the agent is blocked or needs a decision; see the thread.
 * - `declined`: the agent did not apply it, on purpose; see the thread.
 */
export type CommentStatus = 'sent' | 'resolved' | 'question' | 'declined';

/** One message under a comment, after the comment itself. */
export interface CommentReply {
  from: 'agent' | 'user';
  text: string;
  at: number;
}

/** A comment in the Comments view: waiting to be sent, or sent and followed. */
export interface StackedComment {
  id: string;
  target: ReviewTarget;
  message: string;
  /** Kept only when the comment was made in Image mode. */
  imageDataUrl: string | null;
  createdAt: number;
  /** The commented lines are gone from the file: the comment can only quote its snippet. */
  detached?: boolean;
  status?: CommentStatus;
  /** What the agent said under the comment, and the user's answers. */
  thread?: CommentReply[];
  /** Why the last send failed; the comment is back to waiting. */
  error?: string;
}

/** Waiting to be sent: never sent, or put back after a failed send. */
export function isPending(comment: StackedComment): boolean {
  return !comment.status;
}

export interface ReviewBubble {
  /** Changes for every new bubble so its component remounts with fresh state. */
  key: number;
  target: ReviewTarget;
  /** Area the bubble points at, in CSS pixels of the window. */
  rect: CapturePageRect;
  imageDataUrl: string | null;
  includeImage: boolean;
  /** The exact text selected when the bubble opened (Ctrl+C in an empty bubble copies it). */
  selectedText: string;
  draft: string;
  /** Set when the bubble edits a stacked comment instead of making a new one. */
  editingId?: string;
  /** The draft the bubble opened with: unchanged, the bubble holds nothing to lose. */
  initialDraft: string;
  /** The dictated text is on the way: the bubble must not be replaced. */
  dictating?: boolean;
  /** What opened a new comment: the comment shortcut, or a selection in review mode. */
  openedBy?: 'shortcut' | 'selection';
}

/** Past this many stacked comments, the Comments view suggests sending or clearing. */
export const stackSoftLimit = 30;
/** Stacked comments older than this are dropped. */
export const stackMaxAgeMs = 7 * 24 * 60 * 60 * 1000;

const lastModeKey = 'carlito.review.lastMode';

function readLastMode(): Exclude<ReviewMode, 'off'> {
  try {
    return localStorage.getItem(lastModeKey) === 'multiple' ? 'multiple' : 'single';
  } catch {
    return 'single';
  }
}

interface OpenBubbleInput {
  target: ReviewTarget;
  rect: CapturePageRect;
  imageDataUrl: string | null;
  includeImage: boolean;
  selectedText: string;
  editingId?: string;
  draft?: string;
  openedBy?: 'shortcut' | 'selection';
}

interface ReviewState {
  mode: ReviewMode;
  /** The mode Ctrl+Alt+R turns back on. */
  lastMode: Exclude<ReviewMode, 'off'>;
  /** The screen-capture crosshair is showing. */
  capturing: boolean;
  bubble: ReviewBubble | null;
  stack: StackedComment[];
  /** Workspace root the stack belongs to; null until loaded. */
  stackRoot: string | null;
  flash: { key: number; rect: CapturePageRect } | null;
  setMode: (mode: ReviewMode) => void;
  /** Off ↔ the last mode used. */
  toggleMode: () => void;
  setCapturing: (capturing: boolean) => void;
  cancelCapture: () => void;
  openBubble: (bubble: OpenBubbleInput) => void;
  updateBubble: (patch: Partial<Pick<ReviewBubble, 'draft' | 'includeImage' | 'dictating'>>) => void;
  closeBubble: () => void;
  /** Enter in the bubble: save an edit, stack (multiple mode) or send (otherwise). Returns the comment to send now. */
  submitBubble: () => StackedComment | undefined;
  /** Delete the stacked comment the bubble edits. */
  deleteEditedComment: () => void;
  loadStack: (root: string, comments: StackedComment[]) => void;
  updateComments: (patches: Map<string, Partial<Pick<StackedComment, 'target' | 'detached'>>>) => void;
  removeComment: (id: string) => void;
  clearStack: () => void;
  /** Drops the comments the agent handled (resolved or declined). */
  clearHandled: () => void;
  /** Sets where comments are with the agent; `error` and `status` left out are cleared. */
  setStatus: (ids: readonly string[], status: CommentStatus | undefined, error?: string) => void;
  /** Adds a message to a comment's thread. */
  addReply: (id: string, reply: CommentReply) => void;
}

let nextKey = 1;
/** Where focus was before the bubble took it, given back once the review UI closes. */
let returnFocus: HTMLElement | null = null;

/** Remembers the focused element (once per review interaction) to give focus back afterwards. */
export function rememberFocus(): void {
  if (returnFocus) return;
  const focused = document.activeElement;
  returnFocus = focused instanceof HTMLElement && focused !== document.body && !focused.closest('.review-ui') ? focused : null;
}

function restoreFocus(): void {
  const element = returnFocus;
  returnFocus = null;
  if (element?.isConnected) element.focus({ preventScroll: true });
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useReviewStore = create<ReviewState>((set, get) => ({
  mode: 'off',
  lastMode: readLastMode(),
  capturing: false,
  bubble: null,
  stack: [],
  stackRoot: null,
  flash: null,
  setMode: (mode) => {
    if (mode !== 'off') {
      try {
        localStorage.setItem(lastModeKey, mode);
      } catch {
        // The last mode is a convenience only.
      }
    }
    set((state) => ({ mode, lastMode: mode === 'off' ? state.lastMode : mode }));
  },
  toggleMode: () => {
    const { mode, lastMode, setMode } = get();
    setMode(mode === 'off' ? lastMode : 'off');
  },
  setCapturing: (capturing) => set({ capturing }),
  cancelCapture: () => {
    set({ capturing: false });
    restoreFocus();
  },
  openBubble: ({ draft = '', ...bubble }) => {
    const key = nextKey++;
    rememberFocus();
    set({
      bubble: { ...bubble, key, draft, initialDraft: draft },
      // Reopening a stacked comment captures nothing: no shutter flash.
      flash: bubble.editingId ? get().flash : { key, rect: bubble.rect },
    });
  },
  updateBubble: (patch) =>
    set((state) => (state.bubble ? { bubble: { ...state.bubble, ...patch } } : {})),
  closeBubble: () => {
    if (!get().bubble) return;
    set({ bubble: null });
    restoreFocus();
  },
  submitBubble: () => {
    const { bubble, mode, stack } = get();
    const message = bubble?.draft.trim();
    if (!bubble || !message) return;
    const imageDataUrl = bubble.includeImage ? bubble.imageDataUrl : null;
    if (bubble.editingId) {
      set({
        bubble: null,
        stack: stack.map((comment) =>
          comment.id === bubble.editingId ? { ...comment, message, imageDataUrl } : comment,
        ),
      });
      restoreFocus();
      return;
    }
    const comment: StackedComment = { id: newId(), target: bubble.target, message, imageDataUrl, createdAt: Date.now() };
    if (mode === 'multiple') {
      set({ bubble: null, stack: [...stack, comment] });
      restoreFocus();
      return;
    }
    // Sent at once, it still shows in the Comments view to follow what the agent makes of it.
    set({ bubble: null, stack: [...stack, comment] });
    restoreFocus();
    return comment;
  },
  deleteEditedComment: () => {
    const id = get().bubble?.editingId;
    if (!id) return;
    set((state) => ({ bubble: null, stack: state.stack.filter((comment) => comment.id !== id) }));
    restoreFocus();
  },
  loadStack: (root, comments) => set({ stackRoot: root, stack: comments }),
  updateComments: (patches) =>
    set((state) => ({
      stack: state.stack.map((comment) => {
        const patch = patches.get(comment.id);
        return patch ? { ...comment, ...patch } : comment;
      }),
    })),
  removeComment: (id) => set((state) => ({ stack: state.stack.filter((comment) => comment.id !== id) })),
  clearStack: () => set({ stack: [] }),
  clearHandled: () =>
    set((state) => ({ stack: state.stack.filter((comment) => comment.status !== 'resolved' && comment.status !== 'declined') })),
  setStatus: (ids, status, error) => {
    const wanted = new Set(ids);
    set((state) => ({
      stack: state.stack.map((comment) => (wanted.has(comment.id) ? { ...comment, status, error } : comment)),
    }));
  },
  addReply: (id, reply) =>
    set((state) => ({
      stack: state.stack.map((comment) =>
        comment.id === id ? { ...comment, thread: [...(comment.thread ?? []), reply] } : comment,
      ),
    })),
}));

/** True when the open bubble holds a note that closing it would lose. */
export function hasReviewDraft(): boolean {
  const bubble = useReviewStore.getState().bubble;
  if (bubble?.dictating) return true;
  return Boolean(bubble?.draft.trim()) && bubble?.draft !== bubble?.initialDraft;
}
