import type { AgentPermissionRequest, AgentStatus } from '@shared/agent-types';
import { create } from 'zustand';

interface AgentStoreState {
  status: AgentStatus;
  /** The agent asks before acting (permissions set to `ask`), oldest first. */
  permissions: AgentPermissionRequest[];
}

/** The window's agent, as reported by the main process. */
export const useAgentStore = create<AgentStoreState>(() => ({
  status: { state: 'stopped' },
  permissions: [],
}));

function dropPermission(requestId: string): void {
  useAgentStore.setState((state) => ({
    permissions: state.permissions.filter((request) => request.requestId !== requestId),
  }));
}

/** Answers a permission request with one of its options. */
export function answerPermission(requestId: string, optionId: string): void {
  dropPermission(requestId);
  void window.api.agent.answerPermission({ requestId, optionId }).catch(console.error);
}

/** The permission requests shown under a comment. */
export function permissionsFor(
  permissions: AgentPermissionRequest[],
  commentId: string,
): AgentPermissionRequest[] {
  return permissions.filter((request) => request.commentIds.includes(commentId));
}

/** Follows the agent's status and permission requests. Returns the unsubscribe function. */
export function watchAgentStatus(): () => void {
  void window.api.agent
    .status()
    .then((status) => useAgentStore.setState({ status }), console.error);
  const unsubscribers = [
    window.api.agent.onStatusChanged((status) => useAgentStore.setState({ status })),
    window.api.agent.onPermissionRequest((request) =>
      useAgentStore.setState((state) => ({ permissions: [...state.permissions, request] })),
    ),
    window.api.agent.onPermissionClosed(dropPermission),
  ];
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}
