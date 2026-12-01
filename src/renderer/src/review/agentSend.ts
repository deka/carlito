/**
 * Sends review comments to the window's ACP agent and follows them: the
 * agent's tool calls mark them resolved, declined or in question, and a turn
 * that ends without a word about a comment counts as resolved.
 */
import { agentPrompt } from './payload';
import { isPending, useReviewStore, type StackedComment } from './useReviewStore';

/** One agent turn about `comments`, already marked `sent`; settles those the agent said nothing about. */
async function runTurn(comments: StackedComment[], reply: boolean): Promise<void> {
  const sentIds = comments.map((comment) => comment.id);
  const status = await window.api.agent.start().catch(() => undefined);
  const result = await window.api.agent
    .prompt(agentPrompt(comments, status?.commentTools ?? false, reply))
    .catch((error: unknown) => ({ stopReason: undefined, error: error instanceof Error ? error.message : String(error) }));

  // Only the comments still waiting on this turn: a signal may already have settled some.
  const open = useReviewStore
    .getState()
    .stack.filter((comment) => sentIds.includes(comment.id) && comment.status === 'sent')
    .map((comment) => comment.id);
  if (open.length === 0) return;
  if (result.stopReason === 'end_turn') {
    useReviewStore.getState().setStatus(open, 'resolved');
    return;
  }
  const reason =
    result.error ?? (result.stopReason === 'cancelled' ? 'Stopped.' : `The agent stopped (${result.stopReason ?? 'unknown reason'}).`);
  // A reply goes back to the question it answered; a new comment back to waiting. Nothing is lost.
  useReviewStore.getState().setStatus(open, reply ? 'question' : undefined, reason);
}

/** Sends the comments with these ids that are waiting. Each call is one agent turn. */
export async function sendComments(ids: readonly string[]): Promise<void> {
  const store = useReviewStore.getState();
  const wanted = new Set(ids);
  const comments = store.stack.filter((comment) => wanted.has(comment.id) && isPending(comment));
  if (comments.length === 0) return;
  store.setStatus(
    comments.map((comment) => comment.id),
    'sent',
  );
  await runTurn(comments, false);
}

/** The user answers under a comment the agent already worked on: the exchange goes back to the agent. */
export async function replyToComment(id: string, text: string): Promise<void> {
  const store = useReviewStore.getState();
  const current = store.stack.find((comment) => comment.id === id);
  if (!current?.status || current.status === 'sent') return;
  store.addReply(id, { from: 'user', text, at: Date.now() });
  store.setStatus([id], 'sent');
  const comment = useReviewStore.getState().stack.find((candidate) => candidate.id === id);
  if (comment) await runTurn([comment], true);
}

/** Sends the comment the bubble just made, when it is not only stacked. */
export function sendNow(comment: StackedComment | undefined): void {
  if (comment) void sendComments([comment.id]);
}

/** Asks the agent to stop its turn; the comments in it go back to where they were. */
export function stopAgent(): void {
  void window.api.agent.cancel();
}

/** Applies what the agent reports through its comment tools. Returns the unsubscribe. */
export function watchCommentSignals(): () => void {
  return window.api.agent.onCommentSignal((signal) => {
    const store = useReviewStore.getState();
    if (!store.stack.some((comment) => comment.id === signal.commentId)) return;
    if (signal.message) store.addReply(signal.commentId, { from: 'agent', text: signal.message, at: Date.now() });
    store.setStatus([signal.commentId], signal.kind);
  });
}
