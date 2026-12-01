import type { AgentPromptBlock, AgentPromptRequest } from '@shared/agent-types';
import { fileUriFromPath } from '../utils/uriUtils';
import { absolutePath } from './stackSync';
import type { ReviewTarget, StackedComment } from './useReviewStore';

/** `src/foo.ts · lines 43–44`, for people. */
export function targetLabel(target: ReviewTarget): string {
  if (!target.path) return 'Screen area';
  if (!target.startLine) return target.path;
  return `${target.path} · ${linesLabel(target)}`;
}

/** `line 43` or `lines 43–44`. */
export function linesLabel(target: ReviewTarget): string {
  if (!target.startLine) return '';
  return target.startLine === target.endLine || !target.endLine
    ? `line ${target.startLine}`
    : `lines ${target.startLine}–${target.endLine}`;
}

const scopeInstructions = [
  'Each comment is about the passage the user selected, quoted under "Commented text".',
  'Read it as the user meant it, the way a colleague would when reviewing the code with them: what change do they want to see, and where?',
  'If the comment can reasonably mean different things (only the selection or the whole file or project, which wording, which of several approaches), do not pick one yourself: ask first and leave that comment unchanged.',
  'Never apply a narrow reading just because it matches the selection when the user may well have meant more.',
].join('\n');

const toolInstructions = [
  'Report on every comment with the carlito tools, passing its comment_id. This is the only way the user hears from you:',
  '- resolve_comment once you have fully applied it as the user meant it. Silently: no summary, no explanation.',
  '- ask_user when you are blocked, need a decision, or the comment is ambiguous (see above). Ask a short, concrete question, offering the options you see. Then carry on with the other comments.',
  '- decline_comment when it should not be applied (already done, obsolete, wrong), with a one-sentence reason.',
  'Anything you would want to tell the user about a comment (a doubt, a choice you made, a caveat) goes through ask_user, never in a chat message: chat messages are never shown.',
].join('\n');

const noToolInstructions =
  'You cannot reply under a comment here: when a comment is ambiguous or blocked, leave it unchanged rather than guessing.';

/** Where the comment points, in words any agent understands (no tool-specific `@file` syntax). */
function whereText(comment: StackedComment): string {
  const { target } = comment;
  if (!target.path) return 'A screen area of the app (see the screenshot).';
  const lines = target.startLine ? `, ${linesLabel(target)}` : '';
  const how = target.origin === 'markdown' ? ' (selected in the rendered Markdown preview)' : '';
  if (comment.detached) return `File: ${target.path}${how}. The commented lines are no longer in the file: the quote is how they read then.`;
  return `File: ${target.path}${lines}${how}.`;
}

function commentBlocks(comment: StackedComment): AgentPromptBlock[] {
  const { target } = comment;
  const parts = [`<comment id="${comment.id}">`, whereText(comment)];
  if (target.snippet) {
    // The file may have changed since: the quote tells the agent what the comment is about.
    parts.push(`Commented text:\n\`\`\`${target.languageId ?? ''}\n${target.snippet}\n\`\`\``);
  }
  parts.push(`Comment: ${comment.message}`);
  if (comment.thread?.length) {
    const lines = comment.thread.map((reply) => `${reply.from === 'agent' ? 'You' : 'User'}: ${reply.text}`);
    parts.push(`Exchange so far under this comment (the last message is the newest):\n${lines.join('\n')}`);
  }
  parts.push('</comment>');
  const blocks: AgentPromptBlock[] = [{ type: 'text', text: parts.join('\n') }];
  if (target.path) blocks.push({ type: 'resource_link', uri: fileUriFromPath(absolutePath(target.path)), name: target.path });
  const image = comment.imageDataUrl ? imageBlock(comment.imageDataUrl) : undefined;
  if (image) blocks.push(image);
  return blocks;
}

/** `data:image/png;base64,…` as an image block. */
function imageBlock(dataUrl: string): AgentPromptBlock | undefined {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  return match ? { type: 'image', mimeType: match[1]!, data: match[2]! } : undefined;
}

/**
 * The prompt that sends review comments to the agent. `commentTools`: the agent
 * took Carlito's tools, so it is told to report on each comment with them.
 * `reply`: the user answered under a comment the agent already saw.
 */
export function agentPrompt(comments: StackedComment[], commentTools: boolean, reply = false): AgentPromptRequest {
  const count = comments.length === 1 ? 'a comment' : `${comments.length} comments`;
  const opening = reply
    ? 'The user is reviewing the workspace in Carlito, their editor, and answered you under a review comment. ' +
      'Their answer is the last message of the exchange below: act on the comment with it in mind.'
    : `The user is reviewing the workspace in Carlito, their editor, and left ${count} for you below. Apply each one in the workspace.`;
  const intro = [
    opening,
    scopeInstructions,
    commentTools ? toolInstructions : noToolInstructions,
    'The user does not read your chat messages: do not summarise or confirm what you did.',
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    blocks: [{ type: 'text', text: intro }, ...comments.flatMap(commentBlocks)],
    commentIds: comments.map((comment) => comment.id),
  };
}
