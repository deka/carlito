import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AgentCommentSignal } from '@shared/agent-types';

/**
 * The tools agents use to report on review comments, served over MCP's
 * Streamable HTTP transport on 127.0.0.1. One server for the app; each agent
 * session gets its own URL and bearer token, so a call is always tied to the
 * window that sent the comments.
 *
 * Only the part of MCP these tools need is implemented: `initialize`,
 * `tools/list`, `tools/call` and `ping`, answered as plain JSON.
 */

/** What a tool call does on Carlito's side: returns the text sent back to the agent, or throws. */
export type CommentSignalHandler = (signal: AgentCommentSignal) => string;

interface Registration {
  token: string;
  handle: CommentSignalHandler;
}

const serverName = 'carlito';
const knownProtocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const commentIdProperty = {
  type: 'string',
  description: 'The id of the review comment, as given in the prompt (`comment_id`).',
};

const tools = [
  {
    name: 'resolve_comment',
    description:
      'Mark a review comment as handled once you have applied it. The user sees a silent check mark: ' +
      'never explain or summarise what you did. If you had a doubt about what the user meant, or made a choice ' +
      'they should know about, use ask_user instead.',
    inputSchema: {
      type: 'object',
      properties: { comment_id: commentIdProperty },
      required: ['comment_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_user',
    description:
      'Show a message to the user under a review comment. Their reply, if any, comes in a later prompt: ' +
      'do not wait for it, carry on with the other comments. ' +
      'Use it ONLY when you are blocked or need a decision: the comment is ambiguous, conflicts with ' +
      'something else, or cannot be applied as asked. Never use it to report success or progress. ' +
      'Be brief and say exactly what you need.',
    inputSchema: {
      type: 'object',
      properties: {
        comment_id: commentIdProperty,
        message: { type: 'string', description: 'Your question or the blocker, in one or two sentences.' },
      },
      required: ['comment_id', 'message'],
      additionalProperties: false,
    },
  },
  {
    name: 'decline_comment',
    description:
      'Mark a review comment as not applied because it should not be (already done, obsolete, or wrong), ' +
      'with a one-sentence reason shown to the user. If the user must decide, use ask_user instead.',
    inputSchema: {
      type: 'object',
      properties: {
        comment_id: commentIdProperty,
        reason: { type: 'string', description: 'Why the comment is not applied, in one sentence.' },
      },
      required: ['comment_id', 'reason'],
      additionalProperties: false,
    },
  },
];

let server: Server | undefined;
let listening: Promise<number> | undefined;
const registrations = new Map<string, Registration>();

function listen(): Promise<number> {
  listening ??= new Promise<number>((resolve, reject) => {
    server = createServer((request, response) => void serve(request, response));
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve((server!.address() as AddressInfo).port));
  });
  return listening;
}

/** Gives one agent session its tool endpoint. Call `unregister` when the session ends. */
export async function registerCommentTools(handle: CommentSignalHandler): Promise<{
  url: string;
  headers: { name: string; value: string }[];
  unregister: () => void;
}> {
  const port = await listen();
  const id = randomBytes(12).toString('hex');
  const token = randomBytes(24).toString('hex');
  registrations.set(id, { token, handle });
  return {
    url: `http://127.0.0.1:${port}/mcp/${id}`,
    headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
    unregister: () => {
      registrations.delete(id);
    },
  };
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const match = /^\/mcp\/([0-9a-f]+)$/.exec(request.url ?? '');
  const registration = match ? registrations.get(match[1]!) : undefined;
  if (!registration) return end(response, 404);
  if (request.headers.authorization !== `Bearer ${registration.token}`) return end(response, 401);
  // No server-initiated messages: the optional GET stream is not offered.
  if (request.method === 'DELETE') return end(response, 200);
  if (request.method !== 'POST') return end(response, 405, { Allow: 'POST' });

  let message: JsonRpcRequest | JsonRpcRequest[];
  try {
    message = JSON.parse(await readBody(request)) as JsonRpcRequest | JsonRpcRequest[];
  } catch {
    return json(response, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const messages = Array.isArray(message) ? message : [message];
  const replies = messages.flatMap((entry) => {
    const reply = answer(entry, registration);
    return reply ? [reply] : [];
  });
  // Notifications and responses only: accepted, nothing to send back.
  if (replies.length === 0) return end(response, 202);
  json(response, Array.isArray(message) ? replies : replies[0]);
}

function answer(message: JsonRpcRequest, registration: Registration): object | undefined {
  if (message.id === undefined || message.id === null || typeof message.method !== 'string') return undefined;
  const reply = (result: object) => ({ jsonrpc: '2.0', id: message.id, result });
  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' && knownProtocolVersions.includes(requested) ? requested : knownProtocolVersions[0];
      return reply({
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: serverName, version: '1.0.0' },
        instructions:
          'Tools to report on the review comments Carlito sends. Resolve each comment silently when done; ' +
          'use ask_user only when blocked.',
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools });
    case 'tools/call':
      return reply(callTool(message.params, registration));
    default:
      return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } };
  }
}

function callTool(params: Record<string, unknown> | undefined, registration: Registration): object {
  const args = (params?.arguments ?? {}) as Record<string, unknown>;
  const commentId = typeof args.comment_id === 'string' ? args.comment_id : '';
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  let signal: AgentCommentSignal | undefined;
  switch (params?.name) {
    case 'resolve_comment':
      signal = { commentId, kind: 'resolved' };
      break;
    case 'ask_user':
      signal = { commentId, kind: 'question', message: text(args.message) };
      break;
    case 'decline_comment':
      signal = { commentId, kind: 'declined', message: text(args.reason) };
      break;
  }
  if (!signal) return toolResult(`Unknown tool: ${String(params?.name)}`, true);
  if (!commentId) return toolResult('comment_id is required.', true);
  if (signal.kind !== 'resolved' && !signal.message) return toolResult('A message is required.', true);
  try {
    return toolResult(registration.handle(signal), false);
  } catch (error) {
    return toolResult(error instanceof Error ? error.message : String(error), true);
  }
}

function toolResult(text: string, isError: boolean): object {
  return { content: [{ type: 'text', text }], isError };
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      // Tool calls are tiny; anything bigger is not for us.
      if (size > 1024 * 1024) {
        reject(new Error('Request too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function json(response: ServerResponse, body: unknown): void {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

function end(response: ServerResponse, status: number, headers: Record<string, string> = {}): void {
  response.writeHead(status, headers);
  response.end();
}
