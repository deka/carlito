import { runCommand } from '../commands/registry';
import { useAgentConfigured } from '../review/agentAvailability';
import { useAgentStore } from '../agent/useAgentStore';
import { isPending, useReviewStore } from '../review/useReviewStore';
import { useSearchStore } from '../store/useSearchStore';
import { useWorkbenchUiStore } from '../store/useWorkbenchUiStore';
import { WorkspaceMenuButton } from './WorkspaceMenu';

const icons = {
  quickOpen: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12.5 19.25H6.75a2 2 0 0 1-2-2V6.75a2 2 0 0 1 2-2h6l4.5 4.5v1.5" />
      <path d="M12.75 4.75v4.5h4.5" />
      <circle cx="15.5" cy="15.5" r="2.75" />
      <path d="m17.5 17.5 2 2" />
    </svg>
  ),
  explorer: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4.75 4.75h5.5l1.5 2h7.5v12.5H4.75z" />
      <path d="M8 11h8M8 14.5h6" />
    </svg>
  ),
  search: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="5.75" />
      <path d="m15 15 4.25 4.25" />
    </svg>
  ),
  branch: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="7" cy="5.5" r="2" />
      <circle cx="17" cy="8.5" r="2" />
      <circle cx="7" cy="18.5" r="2" />
      <path d="M7 7.5v9M9 13c4.5 0 8-1.2 8-2.5" />
    </svg>
  ),
  comment: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4.75 6.75a2 2 0 0 1 2-2h10.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H11l-4 3.25V15.75h-.25a2 2 0 0 1-2-2z" />
    </svg>
  ),
  comments: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3.75 5.75a2 2 0 0 1 2-2h8.5a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H9l-3.25 2.75v-2.75a2 2 0 0 1-2-2z" />
      <path d="M19.25 8.75a2 2 0 0 1 1 1.75v5.5a2 2 0 0 1-2 2v2.75L15 18h-4.25a2 2 0 0 1-1.6-.8" />
    </svg>
  ),
  terminal: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.75" y="5" width="16.5" height="14" rx="2.25" />
      <path d="m7.5 10 2.5 2.25-2.5 2.25M12 15h4.5" />
    </svg>
  ),
};

export function ActivityBar() {
  const sidebarVisible = useWorkbenchUiStore((state) => state.sidebarVisible);
  const sidebarView = useWorkbenchUiStore((state) => state.sidebarView);
  const explorerActive = sidebarVisible && sidebarView === 'explorer';
  const searchActive = sidebarVisible && sidebarView === 'search';
  const gitActive = sidebarVisible && sidebarView === 'git';
  const agentConfigured = useAgentConfigured();
  const commentsActive = agentConfigured && sidebarVisible && sidebarView === 'comments';
  const reviewMode = useReviewStore((state) => state.mode);
  const stackSize = useReviewStore((state) => state.stack.filter(isPending).length);
  // Questions from the agent count too: they wait for the user as much as unsent comments.
  const questions =
    useReviewStore(
      (state) => state.stack.filter((comment) => comment.status === 'question').length,
    ) + useAgentStore((state) => state.permissions.length);
  const agent = useAgentStore((state) => state.status);
  const agentBusy = agentConfigured && (agent.state === 'working' || agent.state === 'starting');
  const agentName = agent.agentName ?? 'The agent';
  const agentLine = !agentBusy
    ? ''
    : agent.state === 'starting'
      ? `\n${agentName} is starting…`
      : `\n${agentName} is working${agent.activity ? `: ${agent.activity}` : '…'}`;
  const modeLabel =
    reviewMode === 'off'
      ? 'comment mode off'
      : reviewMode === 'single'
        ? 'single: each comment is sent'
        : 'multiple: comments are stacked';

  return (
    <nav className="activity-bar" aria-label="Activity Bar">
      <div className="activity-bar-primary">
        <button
          className="activity-bar-button"
          type="button"
          onClick={() => void runCommand('workbench.action.quickOpen')}
          title="Go to File (Ctrl+P)"
          aria-label="Go to File"
        >
          {icons.quickOpen}
        </button>
        <button
          className={`activity-bar-button ${explorerActive ? 'active' : ''}`}
          type="button"
          onClick={() => useWorkbenchUiStore.getState().toggleSidebarView('explorer')}
          title="Explorer (Ctrl+Shift+E)"
          aria-label="Toggle Explorer"
          aria-pressed={explorerActive}
        >
          {icons.explorer}
        </button>
        <button
          className={`activity-bar-button ${searchActive ? 'active' : ''}`}
          type="button"
          onClick={() => {
            useWorkbenchUiStore.getState().toggleSidebarView('search');
            if (!searchActive) useSearchStore.getState().requestFocus('query');
          }}
          title="Search (Ctrl+Shift+F)"
          aria-label="Toggle Search"
          aria-pressed={searchActive}
        >
          {icons.search}
        </button>
        <button
          className={`activity-bar-button ${gitActive ? 'active' : ''}`}
          type="button"
          onClick={() => void runCommand('workbench.panel.git.toggle')}
          title="Source Control (Ctrl+Shift+G)"
          aria-label="Toggle Source Control"
          aria-pressed={gitActive}
        >
          {icons.branch}
        </button>
        <button
          className={`activity-bar-button activity-comments mode-${reviewMode} ${commentsActive ? 'active' : ''}`}
          type="button"
          onClick={() => {
            // Opening the view with commenting off turns on Single: one click instead of two.
            if (!commentsActive && reviewMode === 'off')
              useReviewStore.getState().setMode('single');
            useWorkbenchUiStore.getState().toggleSidebarView('comments');
          }}
          disabled={!agentConfigured}
          title={
            agentConfigured
              ? `Comments (${modeLabel}${stackSize ? `, ${stackSize} waiting` : ''}${questions ? `, ${questions} to answer` : ''}) · Ctrl+Alt+R toggles the mode${agentLine}`
              : 'Comments need an ACP agent: set one in Settings'
          }
          aria-label="Toggle Comments"
          aria-pressed={commentsActive}
        >
          {reviewMode === 'multiple' ? icons.comments : icons.comment}
          {agentBusy ? (
            <span className="activity-agent-busy" aria-label={agentLine.trim()} />
          ) : null}
          {agentConfigured && stackSize + questions > 0 ? (
            <span className={`activity-badge ${questions > 0 ? 'activity-badge-attention' : ''}`}>
              {stackSize + questions > 99 ? '99+' : stackSize + questions}
            </span>
          ) : null}
        </button>
        <button
          className="activity-bar-button"
          type="button"
          onClick={() => void runCommand('workbench.action.terminal.new')}
          title="New Terminal (Ctrl+Shift+T)"
          aria-label="New Terminal"
        >
          {icons.terminal}
        </button>
      </div>
      <div className="activity-bar-secondary">
        <WorkspaceMenuButton />
      </div>
    </nav>
  );
}
