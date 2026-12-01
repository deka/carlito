/**
 * - `stopped`: no agent process (not started yet, or stopped).
 * - `starting`: the process is launching and the session is being created.
 * - `ready`: the session is open and waiting for a prompt.
 * - `working`: a prompt turn is running.
 * - `error`: the agent failed to start or exited; the next prompt starts it again.
 */
export type AgentState = 'stopped' | 'starting' | 'ready' | 'working' | 'error';

export interface AgentStatus {
  state: AgentState;
  /** Name the agent gave for itself, or the configured command. */
  agentName?: string;
  /** What the agent is doing right now (the title of its current tool call). */
  activity?: string;
  /** Why the agent failed, for `error`. */
  error?: string;
  /** The agent took Carlito's comment tools: it can resolve comments and ask about them. */
  commentTools?: boolean;
}

/** Content of a prompt, mapped one to one onto ACP content blocks. */
export type AgentPromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | { type: 'resource_link'; uri: string; name: string };

export interface AgentPromptRequest {
  blocks: AgentPromptBlock[];
  /** Review comments the prompt carries: the ids the agent's comment tools accept. */
  commentIds: string[];
}

/**
 * What the agent said about a review comment, through Carlito's tools.
 * - `resolved`: applied; nothing to show.
 * - `question`: blocked or needs a decision; `message` goes under the comment.
 * - `declined`: not applied on purpose; `message` gives the reason.
 */
export interface AgentCommentSignal {
  commentId: string;
  kind: 'resolved' | 'question' | 'declined';
  message?: string;
}

/**
 * The agent asks before acting (permissions set to `ask`). Shown under the
 * comments of the running turn; the answer is one of `options`, or nothing
 * when the turn is stopped.
 */
export interface AgentPermissionRequest {
  requestId: string;
  /** The comments of the turn that asks. */
  commentIds: string[];
  /** What the agent wants to do, as it describes it (a command, a file edit…). */
  title: string;
  options: {
    optionId: string;
    name: string;
    kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
  }[];
}

export interface AgentPermissionAnswer {
  requestId: string;
  /** The chosen option; null turns the request down without one. */
  optionId: string | null;
}

export interface AgentPromptResult {
  /** ACP stop reason (`end_turn`, `cancelled`, `max_tokens`…), when the turn ran. */
  stopReason?: string;
  error?: string;
}
