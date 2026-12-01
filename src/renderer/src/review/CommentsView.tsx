import { useEffect, useState } from 'react';
import { DevIcon } from '../components/fileTree/DevIcon';
import { iconForNode } from '../components/fileTree/icons';
import { onActivateKey, RowAction, searchIcons } from '../components/SearchFileSection';
import { titleFromPath } from '../commands/builtin/pathUtils';
import type { AgentPermissionRequest } from '@shared/agent-types';
import { useAgentStore } from '../agent/useAgentStore';
import { stopAgent } from './agentSend';
import { PermissionPrompt } from './PermissionPrompt';
import { openStackedComment, sendStackedComments } from './reviewController';
import { reanchorFromDisk } from './stackSync';
import {
  isPending,
  stackSoftLimit,
  useReviewStore,
  type ReviewMode,
  type StackedComment,
} from './useReviewStore';

const icons = {
  send: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 8 13.5 2.5 11 13.5 7.5 9.5zM7.5 9.5 13.5 2.5" />
    </svg>
  ),
  image: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3" />
    </svg>
  ),
  clear: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9" />
    </svg>
  ),
  clearHandled: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 8.5 5.5 11.5 12.5 4.5M9 12.5h4.5" />
    </svg>
  ),
};

const modes: { mode: ReviewMode; label: string; title: string }[] = [
  { mode: 'off', label: 'Off', title: 'Selections do nothing (Ctrl+Alt+C still comments once)' },
  {
    mode: 'single',
    label: 'Single',
    title: 'Every selection opens a bubble; Enter sends that comment',
  },
  {
    mode: 'multiple',
    label: 'Multiple',
    title: 'Every selection opens a bubble; Enter adds it to the stack',
  },
];

function groupByFile(stack: StackedComment[]): [string, StackedComment[]][] {
  const groups = new Map<string, StackedComment[]>();
  for (const comment of stack) {
    const key = comment.target.path ?? '';
    groups.set(key, [...(groups.get(key) ?? []), comment]);
  }
  return [...groups];
}

/** The mark before a sent comment, and what it means. */
const statusMarks: Record<
  NonNullable<StackedComment['status']>,
  { mark: string; label: string }
> = {
  sent: { mark: '…', label: 'Sent: the agent is working on it' },
  resolved: { mark: '✓', label: 'Handled by the agent' },
  question: { mark: '?', label: 'The agent needs you' },
  declined: { mark: '✕', label: 'Not applied by the agent' },
};

/**
 * Detached is a warning for comments still in play. Once handled, the agent
 * usually changed the commented lines: that is the point, not a problem.
 */
function showsDetached(comment: StackedComment): boolean {
  return (
    Boolean(comment.detached) && comment.status !== 'resolved' && comment.status !== 'declined'
  );
}

/** The row's tooltip: the comment, then what happened to it. */
function rowTitle(comment: StackedComment): string {
  const parts = [comment.message];
  if (showsDetached(comment))
    parts.push('Detached: the commented lines are gone; the original passage will be quoted.');
  if (comment.status) parts.push(statusMarks[comment.status].label);
  for (const reply of comment.thread ?? [])
    parts.push(`${reply.from === 'agent' ? 'Agent' : 'You'}: ${reply.text}`);
  if (comment.error) parts.push(`Not sent: ${comment.error}`);
  return parts.join('\n\n');
}

function linesText(comment: StackedComment): string {
  const { startLine, endLine } = comment.target;
  if (!startLine) return '';
  return endLine && endLine !== startLine ? `${startLine}–${endLine}` : String(startLine);
}

/** Sidebar view: the comment mode, the comments waiting to be sent, and those sent to the agent. */
export function CommentsView() {
  const mode = useReviewStore((state) => state.mode);
  const stack = useReviewStore((state) => state.stack);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  // Files may have changed since the comments were made (or since the last session).
  useEffect(() => {
    void reanchorFromDisk().catch(console.error);
  }, []);

  const store = useReviewStore.getState();
  const groups = groupByFile(stack);
  const pending = stack.filter(isPending).length;
  const permissions = useAgentStore((state) => state.permissions);
  // A request concerns its whole turn: it shows once, under the turn's first comment still listed.
  const permissionHost = (request: AgentPermissionRequest) =>
    request.commentIds.find((id) => stack.some((comment) => comment.id === id));
  const handled = stack.filter(
    (comment) => comment.status === 'resolved' || comment.status === 'declined',
  ).length;
  const working = stack.some((comment) => comment.status === 'sent');
  const toggle = (path: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className="search-view comments-view">
      <div className="file-tree-header">
        <div className="file-tree-heading">
          <span className="file-tree-eyebrow">Comments</span>
        </div>
        <div className="file-tree-header-actions">
          <button
            onClick={() => store.clearHandled()}
            title="Clear Handled Comments"
            aria-label="Clear Handled Comments"
            disabled={handled === 0}
          >
            {icons.clearHandled}
          </button>
          <button
            onClick={() => store.clearStack()}
            title="Clear All Comments"
            aria-label="Clear All Comments"
            disabled={stack.length === 0}
          >
            {icons.clear}
          </button>
        </div>
      </div>
      <div className="comments-controls">
        <div
          className="review-mode-switch comments-mode-switch"
          role="radiogroup"
          aria-label="Comment mode"
        >
          {modes.map((entry) => (
            <button
              key={entry.mode}
              type="button"
              role="radio"
              aria-checked={mode === entry.mode}
              className={mode === entry.mode ? 'on' : ''}
              title={entry.title}
              onClick={() => store.setMode(entry.mode)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>
      <div className="search-body">
        {stack.length === 0 ? (
          <div className="search-empty">
            {mode === 'multiple'
              ? 'Select code or text in a file or a Markdown preview: a bubble opens to write your comment. Each comment you add lands here until you send them all.'
              : mode === 'single'
                ? 'Select code or text in a file or a Markdown preview: a bubble opens to write your comment, and Enter sends it to the agent right away. To comment an image or any area, press Ctrl+Alt+C and drag over it. Switch to Multiple to collect several comments here and send them together.'
                : 'Commenting is off. Choose Single to send each comment right away, or Multiple to collect them here first. Ctrl+Alt+C still comments a selection or a screen area once.'}
          </div>
        ) : (
          <ul>
            {groups.map(([path, comments]) => {
              const isCollapsed = collapsed.has(path);
              const name = path ? titleFromPath(path) : 'Screen areas';
              const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
              return (
                <li key={path} className={`search-file ${isCollapsed ? 'collapsed' : ''}`}>
                  <div
                    className="search-file-title"
                    role="button"
                    tabIndex={0}
                    title={path || 'Areas outside any file'}
                    aria-expanded={!isCollapsed}
                    style={{ paddingLeft: 4 }}
                    onClick={() => toggle(path)}
                    onKeyDown={onActivateKey(() => toggle(path))}
                  >
                    <span className="search-chevron">{searchIcons.chevron}</span>
                    {path ? (
                      <DevIcon icon={iconForNode({ name, path, uri: '', type: 'file' }, false)} />
                    ) : null}
                    <span className="search-file-name">{name}</span>
                    {directory ? <span className="search-file-dir">{directory}</span> : null}
                    <span className="search-count">{comments.length}</span>
                  </div>
                  {isCollapsed ? null : (
                    <ul>
                      {comments.map((comment) => (
                        <li key={comment.id}>
                          <div
                            className={`search-row comment-row ${comment.detached ? 'detached' : ''} ${comment.status ? `comment-${comment.status}` : ''} ${comment.error ? 'comment-failed' : ''}`}
                            role="button"
                            tabIndex={0}
                            style={{ paddingLeft: 22 }}
                            title={rowTitle(comment)}
                            onClick={() => void openStackedComment(comment.id)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') void openStackedComment(comment.id);
                              if (event.key === 'Delete') store.removeComment(comment.id);
                            }}
                          >
                            {comment.status ? (
                              <span
                                className="comment-status"
                                aria-label={statusMarks[comment.status].label}
                              >
                                {statusMarks[comment.status].mark}
                              </span>
                            ) : comment.error ? (
                              <span className="comment-status" aria-label="Not sent">
                                !
                              </span>
                            ) : null}
                            {showsDetached(comment) ? (
                              <span className="comment-detached">detached</span>
                            ) : linesText(comment) ? (
                              <span className="comment-lines">{linesText(comment)}</span>
                            ) : null}
                            {comment.imageDataUrl ? (
                              <span className="comment-image" title="With a capture">
                                {icons.image}
                              </span>
                            ) : null}
                            <span className="comment-message">{comment.message}</span>
                            <span className="search-row-actions">
                              {isPending(comment) ? (
                                <RowAction
                                  title="Send This Comment Only"
                                  onClick={() => void sendStackedComments([comment.id])}
                                >
                                  {icons.send}
                                </RowAction>
                              ) : null}
                              <RowAction
                                title="Delete"
                                onClick={() => store.removeComment(comment.id)}
                              >
                                {searchIcons.dismiss}
                              </RowAction>
                            </span>
                          </div>
                          {permissions
                            .filter((request) => permissionHost(request) === comment.id)
                            .map((request) => (
                              <div
                                key={request.requestId}
                                style={{ paddingLeft: 40, paddingRight: 8 }}
                              >
                                <PermissionPrompt request={request} compact />
                              </div>
                            ))}
                          {comment.thread?.length ? (
                            <div className="comment-thread" style={{ paddingLeft: 40 }}>
                              {comment.thread.map((reply, index) => (
                                <div
                                  key={index}
                                  className={`comment-reply comment-reply-${reply.from}`}
                                  role="button"
                                  tabIndex={-1}
                                  title={reply.text}
                                  onClick={() => void openStackedComment(comment.id)}
                                >
                                  <span className="comment-reply-who">
                                    {reply.from === 'agent' ? 'Agent' : 'You'}
                                  </span>
                                  <span className="comment-reply-text">{reply.text}</span>
                                </div>
                              ))}
                              {comment.status === 'question' ? (
                                <button
                                  type="button"
                                  className="comment-reply-action"
                                  onClick={() => void openStackedComment(comment.id)}
                                >
                                  Answer
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {stack.length > stackSoftLimit ? (
          <div className="search-message search-warning">
            {stack.length} comments waiting. Consider sending them or clearing the ones you no
            longer need.
          </div>
        ) : null}
      </div>
      <div className="comments-footer">
        {working ? (
          <button
            type="button"
            className="review-secondary"
            title="Stop the agent's current turn"
            onClick={stopAgent}
          >
            Stop
          </button>
        ) : (
          <span className="comments-footer-note">Kept 7 days, outside the repository.</span>
        )}
        <button
          type="button"
          className="review-send"
          disabled={pending === 0}
          onClick={() => void sendStackedComments()}
        >
          Send all ({pending})
        </button>
      </div>
    </div>
  );
}
