import type { ReviewTarget, SentBatch, StackedComment } from './useReviewStore';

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

/** `@src/foo.ts#43-44`, the reference Claude Code reads the lines from. Detached comments only name the file. */
function reference(comment: StackedComment): string | undefined {
  const { target } = comment;
  if (!target.path) return undefined;
  if (!target.startLine || comment.detached) return `@${target.path}`;
  const end = target.endLine && target.endLine !== target.startLine ? `-${target.endLine}` : '';
  return `@${target.path}#${target.startLine}${end}`;
}

/** One comment as typed into the Claude terminal; `image` is its attachment number. */
function commentPrompt(comment: StackedComment, image: number | undefined): string {
  const parts: string[] = [];
  const ref = reference(comment);
  if (ref) parts.push(ref);
  // Without valid line numbers, quote the passage so Claude knows what the comment is about.
  if ((!comment.target.startLine || comment.detached) && comment.target.snippet) {
    parts.push(comment.target.snippet.split('\n').map((line) => `> ${line}`).join('\n'));
  }
  parts.push(comment.message);
  if (image) parts.push(`[Image #${image}]`);
  return parts.join('\n');
}

/** The comments grouped by file (in order of first appearance), each with its image number. */
function numbered(batch: SentBatch): { comment: StackedComment; image: number | undefined }[] {
  const byFile = new Map<string, StackedComment[]>();
  for (const comment of batch.comments) {
    const key = comment.target.path ?? '';
    byFile.set(key, [...(byFile.get(key) ?? []), comment]);
  }
  let image = 0;
  return [...byFile.values()].flat().map((comment) => ({ comment, image: comment.imageDataUrl ? ++image : undefined }));
}

/** The text that would be pasted into the Claude terminal, comments grouped by file. */
export function promptText(batch: SentBatch): string {
  const entries = numbered(batch);
  if (entries.length === 1) return commentPrompt(entries[0]!.comment, entries[0]!.image);
  return [`Review comments (${entries.length}):`, ...entries.map((entry) => commentPrompt(entry.comment, entry.image))].join('\n\n');
}

/** Shortens a data URL so the JSON stays readable: kind, size and the first bytes. */
function elideDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  const data = dataUrl.slice(comma + 1);
  const bytes = Math.round((data.length * 3) / 4);
  return `${dataUrl.slice(0, comma + 1)}${data.slice(0, 24)}… (${(bytes / 1024).toFixed(1)} KB)`;
}

/** Everything that would go to Claude, raw. Captures are elided unless `fullImages`. */
export function payloadObject(batch: SentBatch, fullImages = false) {
  const images: { id: string; mediaType: string; data: string }[] = [];
  const comments = numbered(batch).map(({ comment, image }) => {
    const { target } = comment;
    let imageId: string | null = null;
    if (comment.imageDataUrl && image) {
      imageId = `image-${image}`;
      images.push({
        id: imageId,
        mediaType: comment.imageDataUrl.slice(5, comment.imageDataUrl.indexOf(';')),
        data: fullImages ? comment.imageDataUrl : elideDataUrl(comment.imageDataUrl),
      });
    }
    return {
      file: target.path ?? null,
      lines: target.startLine && !comment.detached ? [target.startLine, target.endLine ?? target.startLine] : null,
      reference: reference(comment) ?? null,
      origin: target.origin,
      language: target.languageId ?? null,
      status: comment.detached ? 'detached' : 'anchored',
      snippet: target.snippet ?? null,
      comment: comment.message,
      image: imageId,
      createdAt: new Date(comment.createdAt).toISOString(),
    };
  });
  return { kind: batch.kind, prompt: promptText(batch), comments, images };
}
