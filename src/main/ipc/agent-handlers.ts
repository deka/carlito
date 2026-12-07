import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { IPC } from '@shared/ipc';
import type {
  AgentCommentSignal,
  AgentPermissionAnswer,
  AgentPermissionRequest,
  AgentPromptRequest,
  AgentPromptResult,
  AgentStatus,
} from '@shared/agent-types';
import { AcpAgent } from '../agent/AcpAgent';
import { loadUserConfig } from '../config/user-config';
import { isRemoteWindow, notAvailableRemotelyMessage, windowFromEvent, workspaceRootFor } from './workspace-state';

/** One agent per window, keyed by `webContents.id`. */
const agents = new Map<number, AcpAgent>();
/** Windows whose `destroyed` event already stops their agent. */
const watchedWindows = new Set<number>();

function sendStatus(sender: WebContents, status: AgentStatus): void {
  // The agent may report its exit after the window is gone.
  if (!sender.isDestroyed()) sender.send(IPC.agentStatusChanged, status);
}

function stopAgent(webContentsId: number): void {
  agents.get(webContentsId)?.dispose();
  agents.delete(webContentsId);
}

/**
 * The window's agent for the current config and workspace. A changed command,
 * environment or workspace replaces the running agent with a new one.
 */
function agentFor(event: IpcMainInvokeEvent): AcpAgent | undefined {
  const { sender } = event;
  const win = windowFromEvent(event);
  // The agent runs on this machine: it cannot work in a folder on an SSH host yet.
  if (isRemoteWindow(win)) {
    stopAgent(sender.id);
    return undefined;
  }
  const config = loadUserConfig().agent;
  const cwd = workspaceRootFor(win);
  const current = agents.get(sender.id);
  if (
    current &&
    config &&
    current.cwd === cwd &&
    JSON.stringify(current.config) === JSON.stringify(config)
  )
    return current;
  if (current) stopAgent(sender.id);
  if (!config) {
    sendStatus(sender, { state: 'stopped' });
    return undefined;
  }
  const send = (channel: string, payload: unknown) => {
    if (!sender.isDestroyed()) sender.send(channel, payload);
  };
  const agent = new AcpAgent(config, cwd, {
    onStatus: (status) => sendStatus(sender, status),
    onCommentSignal: (signal: AgentCommentSignal) => send(IPC.agentCommentSignal, signal),
    onPermissionRequest: (request: AgentPermissionRequest) =>
      send(IPC.agentPermissionRequest, request),
    onPermissionClosed: (requestId: string) => send(IPC.agentPermissionClosed, requestId),
  });
  agents.set(sender.id, agent);
  if (!watchedWindows.has(sender.id)) {
    const webContentsId = sender.id;
    watchedWindows.add(webContentsId);
    sender.once('destroyed', () => {
      stopAgent(webContentsId);
      watchedWindows.delete(webContentsId);
    });
  }
  return agent;
}

export function registerAgentHandlers(): void {
  ipcMain.handle(IPC.agentStart, async (event): Promise<AgentStatus> => {
    const agent = agentFor(event);
    if (!agent && isRemoteWindow(windowFromEvent(event))) {
      return { state: 'error', error: notAvailableRemotelyMessage };
    }
    if (!agent) return { state: 'stopped' };
    await agent.start().catch(() => {});
    return agent.currentStatus();
  });
  ipcMain.handle(
    IPC.agentPrompt,
    async (event, request: AgentPromptRequest): Promise<AgentPromptResult> => {
      const agent = agentFor(event);
      if (!agent && isRemoteWindow(windowFromEvent(event))) return { error: notAvailableRemotelyMessage };
      if (!agent) return { error: 'No agent is configured.' };
      return agent.prompt(request.blocks, request.commentIds);
    },
  );
  ipcMain.handle(IPC.agentCancel, (event) => {
    agents.get(event.sender.id)?.cancel();
  });
  ipcMain.handle(IPC.agentPermissionAnswer, (event, answer: AgentPermissionAnswer) => {
    agents.get(event.sender.id)?.answerPermission(answer);
  });
  ipcMain.handle(IPC.agentStop, (event) => {
    stopAgent(event.sender.id);
    sendStatus(event.sender, { state: 'stopped' });
  });
  ipcMain.handle(
    IPC.agentStatus,
    (event): AgentStatus => agents.get(event.sender.id)?.currentStatus() ?? { state: 'stopped' },
  );
}
