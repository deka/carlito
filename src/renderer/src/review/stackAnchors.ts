/**
 * Monaco side of the comment stack: a gutter icon on each commented range of
 * an open file, lines that follow edits live, and a click on the icon that
 * reopens the comment. Loaded on demand, once an editor tab exists.
 */
import * as monaco from '@codingame/monaco-vscode-editor-api';
import { openStackedComment } from './reviewController';
import { workspaceRelativePath } from './reviewPaths';
import { anchorPatch, liveTrackedPaths } from './stackSync';
import { useReviewStore, type StackedComment } from './useReviewStore';

interface ModelAnchors {
  path: string;
  /** Comment id → decoration tracking its lines (invisible). */
  ranges: Map<string, string>;
  /** Gutter icons, one per comment start line. */
  glyphs: string[];
  timer?: ReturnType<typeof setTimeout>;
}

const anchors = new Map<monaco.editor.ITextModel, ModelAnchors>();
const syncDelayMs = 300;
let installed = false;

function modelPath(model: monaco.editor.ITextModel): string | undefined {
  return model.uri.scheme === 'file' ? workspaceRelativePath(model.uri.fsPath) : undefined;
}

function commentsFor(path: string): StackedComment[] {
  return useReviewStore.getState().stack.filter((comment) => comment.target.path === path && comment.target.startLine);
}

function trackedRange(model: monaco.editor.ITextModel, comment: StackedComment): monaco.IRange | undefined {
  const { startLine, endLine } = comment.target;
  if (!startLine || !endLine || comment.detached || endLine > model.getLineCount()) return undefined;
  return { startLineNumber: startLine, startColumn: 1, endLineNumber: endLine, endColumn: model.getLineMaxColumn(endLine) };
}

/** The gutter icon's tooltip: where the comment is with the agent, and the last word under it. */
function glyphHover(comment: StackedComment): string {
  const heading: Record<NonNullable<StackedComment['status']>, string> = {
    sent: '**Sent to the agent** — working on it',
    resolved: '**Handled by the agent** — click to follow up',
    question: '**The agent needs you** — click to answer',
    declined: '**Not applied by the agent** — click to follow up',
  };
  const last = comment.thread?.at(-1);
  const parts = [comment.status ? heading[comment.status] : '**Comment for the agent** — click to edit', comment.message];
  if (last) parts.push(`${last.from === 'agent' ? 'Agent' : 'You'}: ${last.text}`);
  return parts.join('\n\n');
}

/** Re-creates the tracking ranges and gutter icons from the store's lines. */
function redraw(model: monaco.editor.ITextModel, entry: ModelAnchors): void {
  const comments = commentsFor(entry.path);
  const tracked = comments.flatMap((comment) => {
    const range = trackedRange(model, comment);
    return range ? [{ comment, range }] : [];
  });
  const ids = model.deltaDecorations(
    [...entry.ranges.values()],
    tracked.map(({ range }) => ({
      range,
      options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges },
    })),
  );
  entry.ranges = new Map(tracked.map(({ comment }, index) => [comment.id, ids[index]!]));
  entry.glyphs = model.deltaDecorations(
    entry.glyphs,
    tracked.map(({ comment, range }) => ({
      range: { startLineNumber: range.startLineNumber, startColumn: 1, endLineNumber: range.startLineNumber, endColumn: 1 },
      options: {
        glyphMarginClassName: comment.status ? `review-glyph review-glyph-${comment.status}` : 'review-glyph',
        glyphMarginHoverMessage: { value: glyphHover(comment) },
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    })),
  );
}

/** Writes the lines the tracking ranges moved to back into the store. */
function readBack(model: monaco.editor.ITextModel, entry: ModelAnchors): void {
  const patches = new Map<string, Partial<Pick<StackedComment, 'target' | 'detached'>>>();
  for (const comment of commentsFor(entry.path)) {
    const id = entry.ranges.get(comment.id);
    const range = id ? model.getDecorationRange(id) : null;
    if (!id) continue;
    if (!range || range.isEmpty()) {
      patches.set(comment.id, { detached: true });
      continue;
    }
    // A range ending at column 1 stops before that line.
    const endLine = range.endColumn === 1 && range.endLineNumber > range.startLineNumber ? range.endLineNumber - 1 : range.endLineNumber;
    // The snippet follows the edits too, so the comment is found again after a restart.
    const snippet = model.getValueInRange({ startLineNumber: range.startLineNumber, startColumn: 1, endLineNumber: endLine, endColumn: model.getLineMaxColumn(endLine) }, monaco.editor.EndOfLinePreference.LF);
    const { target } = comment;
    if (range.startLineNumber === target.startLine && endLine === target.endLine && snippet === target.snippet) continue;
    patches.set(comment.id, { target: { ...target, startLine: range.startLineNumber, endLine, snippet } });
  }
  if (patches.size > 0) useReviewStore.getState().updateComments(patches);
}

/** The file changed wholesale (reloaded from disk, rewritten by Claude…): find each snippet again. */
function reanchor(model: monaco.editor.ITextModel, entry: ModelAnchors): void {
  const lines = model.getLinesContent();
  const patches = new Map<string, Partial<Pick<StackedComment, 'target' | 'detached'>>>();
  for (const comment of commentsFor(entry.path)) {
    const patch = anchorPatch(comment, lines);
    if (patch) patches.set(comment.id, patch);
  }
  if (patches.size > 0) useReviewStore.getState().updateComments(patches);
  else redraw(model, entry);
}

function track(model: monaco.editor.ITextModel): void {
  const path = modelPath(model);
  if (!path || anchors.has(model)) return;
  const entry: ModelAnchors = { path, ranges: new Map(), glyphs: [] };
  anchors.set(model, entry);
  liveTrackedPaths.add(path);
  reanchor(model, entry);
  model.onDidChangeContent((event) => {
    if (entry.timer) clearTimeout(entry.timer);
    if (event.isFlush) {
      entry.timer = undefined;
      reanchor(model, entry);
      return;
    }
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      readBack(model, entry);
    }, syncDelayMs);
  });
  model.onWillDispose(() => {
    if (entry.timer) clearTimeout(entry.timer);
    anchors.delete(model);
    if (![...anchors.values()].some((other) => other.path === path)) liveTrackedPaths.delete(path);
  });
}

function watchEditor(editor: monaco.editor.ICodeEditor): void {
  editor.onMouseDown((event) => {
    if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
    const model = editor.getModel();
    const line = event.target.position?.lineNumber;
    const path = model ? modelPath(model) : undefined;
    if (!path || !line) return;
    const comment = commentsFor(path).find((candidate) => !candidate.detached && candidate.target.startLine === line);
    if (!comment) return;
    event.event.preventDefault();
    void openStackedComment(comment.id);
  });
}

/** Starts tracking every open model (and the ones opened later) and listening to gutter clicks. */
export function installStackAnchors(): void {
  if (installed) return;
  installed = true;
  // Comments added, removed, edited or moved: redraw the files they belong to.
  useReviewStore.subscribe((state, previous) => {
    if (state.stack === previous.stack) return;
    for (const [model, entry] of anchors) {
      if (model.isDisposed()) continue;
      // Edits not read back yet: take their lines first, or the redraw would move the ranges back.
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = undefined;
        readBack(model, entry);
      }
      redraw(model, entry);
    }
  });
  monaco.editor.getModels().forEach(track);
  monaco.editor.onDidCreateModel(track);
  monaco.editor.getEditors().forEach(watchEditor);
  monaco.editor.onDidCreateEditor(watchEditor);
}
