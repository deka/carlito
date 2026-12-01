import { useAgentStore } from '../agent/useAgentStore';
import { useAgentConfigured } from '../review/agentAvailability';

const labels = {
  stopped: 'idle',
  starting: 'starting…',
  ready: 'ready',
  working: 'working…',
  error: 'error',
} as const;

/** The review agent's state, shown only once an agent is configured. */
export function AgentStatusIndicator() {
  const configured = useAgentConfigured();
  const status = useAgentStore((state) => state.status);
  const asking = useAgentStore((state) => state.permissions.length);
  if (!configured) return null;
  const name = status.agentName ?? 'Agent';
  if (asking > 0) {
    return (
      <span
        className="status-item status-agent status-agent-asking"
        title={`${name} waits for your permission: see the Comments view`}
      >
        {name} · needs permission
      </span>
    );
  }
  const detail = status.state === 'error' ? status.error : status.activity;
  return (
    <span
      className={`status-item status-agent status-agent-${status.state}`}
      title={detail ? `${name}: ${detail}` : `${name} is ${labels[status.state]}`}
    >
      {name} ·{' '}
      {status.state === 'working' && status.activity ? status.activity : labels[status.state]}
    </span>
  );
}
