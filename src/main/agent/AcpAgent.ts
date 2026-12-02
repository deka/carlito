import { spawn, type ChildProcess } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { app } from 'electron';
import type {
  ClientConnection,
  ContentBlock,
  McpServer,
  NewSessionResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification,
} from '@agentclientprotocol/sdk';
import type { CarloAgentConfig } from '@shared/app-config';
import type {
  AgentCommentSignal,
  AgentPermissionAnswer,
  AgentPermissionRequest,
  AgentPromptBlock,
  AgentPromptResult,
  AgentStatus,
} from '@shared/agent-types';
import { randomUUID } from 'node:crypto';
import { registerCommentTools } from './commentToolsServer';
import { userPathReady } from '../user-path';

export interface AcpAgentEvents {
  onStatus: (status: AgentStatus) => void;
  onCommentSignal: (signal: AgentCommentSignal) => void;
  /** Permissions set to `ask`: the agent asks before acting. */
  onPermissionRequest: (request: AgentPermissionRequest) => void;
  onPermissionClosed: (requestId: string) => void;
}

/** A tool call title naming one of Carlito's comment tools (`mcp__carlito__resolve_comment`, `carlito/ask_user`…). */
function isCommentTool(title: string): boolean {
  return title.includes('carlito') && /resolve_comment|ask_user|decline_comment/.test(title);
}

/** Mode ids that let an agent act without asking, most permissive first (Claude, Codex, others). */
const permissiveModeIds = ['bypassPermissions', 'agent-full-access', 'full-access', 'yolo'];

/** Kept from the agent's stderr to explain a failed start. */
const stderrTailLength = 2000;

/**
 * One ACP agent process and its session, for one window.
 *
 * The process starts on the first prompt (or an explicit `start`), in the
 * window's workspace, and is killed by `dispose`. A different config or
 * workspace on the next prompt restarts it.
 */
export class AcpAgent {
  private process: ChildProcess | undefined;
  private connection: ClientConnection | undefined;
  private sessionId: string | undefined;
  private starting: Promise<void> | undefined;
  /** Prompts run one after another: ACP sessions take one turn at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  private stderrTail = '';
  private status: AgentStatus = { state: 'stopped' };
  private disposed = false;
  /** Comments sent in this session: the ids the comment tools accept. */
  private readonly commentIds = new Set<string>();
  private unregisterTools: (() => void) | undefined;
  /** The agent accepts image blocks; without it, captures become a line of text. */
  private acceptsImages = false;

  /** Comments of the turn running now: where its permission requests are shown. */
  private turnCommentIds: string[] = [];
  /** Permission requests waiting for the user, by request id. */
  private readonly pendingPermissions = new Map<string, (optionId: string | null) => void>();
  /** Tool call titles seen in session updates: a permission request may carry only the id. */
  private readonly toolTitles = new Map<string, string>();

  constructor(
    readonly config: CarloAgentConfig,
    readonly cwd: string,
    private readonly events: AcpAgentEvents,
  ) {}

  currentStatus(): AgentStatus {
    return this.status;
  }

  /** Starts the process and opens the session, once. */
  start(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('The agent was stopped.'));
    this.starting ??= this.open().catch((error: unknown) => {
      this.fail(error);
      throw error;
    });
    return this.starting;
  }

  prompt(blocks: AgentPromptBlock[], commentIds: string[] = []): Promise<AgentPromptResult> {
    const run = async (): Promise<AgentPromptResult> => {
      try {
        await this.start();
        for (const id of commentIds) this.commentIds.add(id);
        const { connection, sessionId } = this;
        if (!connection || !sessionId) return { error: 'The agent is not running.' };
        this.turnCommentIds = commentIds;
        this.setStatus({ ...this.status, state: 'working', activity: undefined });
        const response = await connection.agent.request('session/prompt', {
          sessionId,
          prompt: blocks.map((block) => toContentBlock(block, this.acceptsImages)),
        });
        if (!this.disposed) this.setStatus({ ...this.status, state: 'ready', activity: undefined });
        return { stopReason: response.stopReason };
      } catch (error) {
        if (this.status.state === 'working')
          this.setStatus({ ...this.status, state: 'ready', activity: undefined });
        return { error: errorMessage(error) };
      } finally {
        // A request the agent left open must not outlive its turn.
        this.closePermissions();
        this.turnCommentIds = [];
        this.toolTitles.clear();
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result;
    return result;
  }

  /** Asks the agent to stop the running turn; its prompt then resolves with `cancelled`. */
  cancel(): void {
    // ACP: on cancel, the client answers its open permission requests with `cancelled`.
    this.closePermissions();
    const { connection, sessionId } = this;
    if (connection && sessionId)
      void connection.agent.notify('session/cancel', { sessionId }).catch(() => {});
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closePermissions();
    this.connection?.close();
    this.process?.kill();
    this.unregisterTools?.();
    this.setStatus({ state: 'stopped' });
  }

  private async open(): Promise<void> {
    this.stderrTail = '';
    this.setStatus({ state: 'starting', agentName: this.config.command });
    const acp = await import('@agentclientprotocol/sdk');
    await userPathReady();
    const child = spawn(this.config.command, this.config.args, {
      cwd: this.cwd,
      env: { ...process.env, ...this.config.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.process = child;
    const spawned = new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-stderrTailLength);
    });
    child.once('exit', (code, signal) => this.exited(code, signal));
    await spawned;

    const stream = acp.ndJsonStream(
      Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>,
    );
    const connection = acp
      .client({ name: 'carlito' })
      .onRequest(acp.methods.client.session.requestPermission, ({ params }) =>
        this.requestPermission(params),
      )
      .onNotification(acp.methods.client.session.update, ({ params }) => this.sessionUpdate(params))
      .connect(stream);
    this.connection = connection;

    const initialized = await connection.agent.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: 'carlito', version: app.getVersion() },
    });
    const agentName =
      initialized.agentInfo?.title ?? initialized.agentInfo?.name ?? this.config.command;
    this.acceptsImages = Boolean(initialized.agentCapabilities?.promptCapabilities?.image);
    const mcpServers: McpServer[] = [];
    // Without HTTP MCP support, the agent cannot report on comments: a turn's end is all Carlito learns.
    if (initialized.agentCapabilities?.mcpCapabilities?.http) {
      const tools = await registerCommentTools((signal) => this.commentSignal(signal));
      this.unregisterTools?.();
      this.unregisterTools = tools.unregister;
      mcpServers.push({ type: 'http', name: 'carlito', url: tools.url, headers: tools.headers });
    }
    const session = await connection.agent.request(acp.methods.agent.session.new, {
      cwd: this.cwd,
      mcpServers,
    });
    this.sessionId = session.sessionId;
    this.commentIds.clear();
    if (this.config.permissions === 'allow-all') await this.usePermissiveMode(session);
    if (this.disposed) return;
    this.setStatus({ state: 'ready', agentName, commentTools: mcpServers.length > 0 });
  }

  /** Switches the session to the agent's "don't ask" mode, through config options or the older modes API. */
  private async usePermissiveMode(session: NewSessionResponse): Promise<void> {
    const { connection } = this;
    if (!connection) return;
    const modeOption = session.configOptions?.find(
      (option) => option.category === 'mode' && option.type === 'select',
    );
    if (modeOption && modeOption.type === 'select') {
      const values = modeOption.options
        .flatMap((entry) => ('group' in entry ? entry.options : [entry]))
        .map((entry) => entry.value);
      const value = permissiveModeIds.find((id) => values.includes(id));
      if (value && value !== modeOption.currentValue) {
        await connection.agent.request('session/set_config_option', {
          sessionId: session.sessionId,
          configId: modeOption.id,
          value,
        });
      }
      return;
    }
    const modes = session.modes;
    const modeId = permissiveModeIds.find((id) =>
      modes?.availableModes.some((mode) => mode.id === id),
    );
    if (modes && modeId && modeId !== modes.currentModeId) {
      await connection.agent.request('session/set_mode', { sessionId: session.sessionId, modeId });
    }
  }

  /** A comment tool call: checked against the comments sent, then passed to the window. */
  private commentSignal(signal: AgentCommentSignal): string {
    if (!this.commentIds.has(signal.commentId)) {
      throw new Error(`Unknown comment_id "${signal.commentId}". Use an id given in the prompt.`);
    }
    this.events.onCommentSignal(signal);
    switch (signal.kind) {
      case 'resolved':
        return 'Resolved.';
      case 'question':
        return 'Shown to the user. Their reply, if any, comes in a later turn: carry on with the other comments and do not wait.';
      case 'declined':
        return 'Declined.';
    }
  }

  /** The user's answer to a permission request shown under a comment. */
  answerPermission({ requestId, optionId }: AgentPermissionAnswer): void {
    const resolve = this.pendingPermissions.get(requestId);
    if (!resolve) return;
    this.pendingPermissions.delete(requestId);
    resolve(optionId);
    this.events.onPermissionClosed(requestId);
  }

  /** Turns down every open permission request (turn stopped or over, agent gone). */
  private closePermissions(): void {
    for (const requestId of [...this.pendingPermissions.keys()])
      this.answerPermission({ requestId, optionId: null });
  }

  private async requestPermission(
    params: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    const selected = (optionId: string | null): RequestPermissionResponse =>
      optionId
        ? { outcome: { outcome: 'selected', optionId } }
        : { outcome: { outcome: 'cancelled' } };
    const { toolCall } = params;
    const title = toolCall.title ?? this.toolTitles.get(toolCall.toolCallId) ?? 'An action';
    // Carlito's own comment tools only report back: asking about them would be noise.
    if (this.config.permissions === 'allow-all' || isCommentTool(title)) {
      const option = ['allow_always', 'allow_once']
        .map((kind) => params.options.find((candidate) => candidate.kind === kind))
        .find(Boolean);
      return selected(option?.optionId ?? null);
    }
    // `ask`: the user answers under the comments of the turn.
    const requestId = randomUUID();
    const answered = new Promise<string | null>((resolve) =>
      this.pendingPermissions.set(requestId, resolve),
    );
    this.events.onPermissionRequest({
      requestId,
      commentIds: this.turnCommentIds,
      title,
      options: params.options.map(({ optionId, name, kind }) => ({ optionId, name, kind })),
    });
    return selected(await answered);
  }

  private sessionUpdate({ update }: SessionNotification): void {
    if (this.status.state !== 'working') return;
    if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return;
    if (update.title) this.toolTitles.set(update.toolCallId, update.title);
    // Calls to Carlito's own comment tools show up on the comments, not as activity.
    if (update.title && !isCommentTool(update.title))
      this.setStatus({ ...this.status, activity: update.title });
  }

  private exited(code: number | null, signal: NodeJS.Signals | null): void {
    this.connection?.close();
    this.connection = undefined;
    this.sessionId = undefined;
    this.unregisterTools?.();
    this.unregisterTools = undefined;
    this.process = undefined;
    this.closePermissions();
    if (this.disposed) return;
    const detail = this.stderrTail.trim().split('\n').slice(-3).join('\n');
    const reason = signal ? `killed by ${signal}` : `exit code ${code}`;
    this.fail(new Error(`The agent stopped (${reason})${detail ? `: ${detail}` : '.'}`));
  }

  private fail(error: unknown): void {
    // The next prompt starts a fresh process.
    this.starting = undefined;
    this.process?.kill();
    if (!this.disposed)
      this.setStatus({
        state: 'error',
        agentName: this.status.agentName,
        error: errorMessage(error, this.config.command),
      });
  }

  private setStatus(status: AgentStatus): void {
    this.status = status;
    this.events.onStatus(status);
  }
}

function toContentBlock(block: AgentPromptBlock, acceptsImages: boolean): ContentBlock {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'image':
      return acceptsImages
        ? { type: 'image', mimeType: block.mimeType, data: block.data }
        : {
            type: 'text',
            text: '(A screenshot was attached, but this agent does not accept images.)',
          };
    case 'resource_link':
      return { type: 'resource_link', uri: block.uri, name: block.name };
  }
}

function errorMessage(error: unknown, command?: string): string {
  if (command && (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
    return `Command not found: ${command}`;
  }
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) return String(error.message);
  return String(error);
}
