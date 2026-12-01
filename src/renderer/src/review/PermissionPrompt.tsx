import type { AgentPermissionRequest } from '@shared/agent-types';
import { answerPermission } from '../agent/useAgentStore';

/** The agent asks before acting: what it wants to do, and its own answer buttons (allow, always, reject…). */
export function PermissionPrompt({
  request,
  compact = false,
}: {
  request: AgentPermissionRequest;
  compact?: boolean;
}) {
  return (
    <div
      className={`review-permission ${compact ? 'review-permission-compact' : ''}`}
      role="group"
      aria-label="The agent asks for permission"
    >
      <span className="review-permission-title" title={request.title}>
        <span className="review-permission-label">Allow?</span> {request.title}
      </span>
      <span className="review-permission-options">
        {request.options.map((option) => (
          <button
            key={option.optionId}
            type="button"
            className={
              option.kind.startsWith('allow')
                ? 'review-permission-allow'
                : 'review-permission-reject'
            }
            onClick={(event) => {
              event.stopPropagation();
              answerPermission(request.requestId, option.optionId);
            }}
          >
            {option.name}
          </button>
        ))}
      </span>
    </div>
  );
}
