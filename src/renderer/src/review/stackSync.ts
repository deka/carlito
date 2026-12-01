/**
 * Keeps the comment stack alive and in place without Monaco: loads and saves
 * it per workspace, re-anchors comments of closed files from disk, and loads
 * the Monaco side (gutter icons, live tracking) once an editor tab exists.
 */
import { isBinaryPreviewPath } from '@shared/image-types';
import { useEditorStore } from '../store/useEditorStore';
import { findSnippet } from './anchor';
import { loadStack, saveStack } from './stackStorage';
import { useReviewStore, type StackedComment, type ReviewTarget } from './useReviewStore';

/** Workspace-relative paths whose comments an open editor model is tracking live. */
export const liveTrackedPaths = new Set<string>();

const saveDelayMs = 250;

/** Absolute path of a workspace-relative `path`. */
export function absolutePath(path: string): string {
  if (path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path)) return path;
  const root = useEditorStore.getState().workspace?.rootPath ?? '';
  return `${root.replace(/[\\/]$/, '')}/${path}`;
}

type Patch = Partial<Pick<StackedComment, 'target' | 'detached'>>;

/** Where `comment` now sits in `lines`, as a patch (undefined when nothing moved). */
export function anchorPatch(comment: StackedComment, lines: readonly string[]): Patch | undefined {
  const { target } = comment;
  if (!target.startLine || !target.endLine || !target.snippet) return undefined;
  const start = findSnippet(lines, target.snippet, target.startLine);
  if (start === undefined) return comment.detached ? undefined : { detached: true };
  const span = target.endLine - target.startLine;
  if (start === target.startLine && !comment.detached) return undefined;
  const moved: ReviewTarget = { ...target, startLine: start, endLine: start + span };
  return { target: moved, detached: false };
}

/**
 * Re-anchors stacked comments (all, or `ids`) against the files on disk.
 * Files open in an editor are skipped: their model tracks them live.
 */
export async function reanchorFromDisk(ids?: readonly string[]): Promise<void> {
  const wanted = ids ? new Set(ids) : undefined;
  const byPath = new Map<string, StackedComment[]>();
  for (const comment of useReviewStore.getState().stack) {
    const { path, startLine } = comment.target;
    if (!path || !startLine || (wanted && !wanted.has(comment.id)) || liveTrackedPaths.has(path)) continue;
    byPath.set(path, [...(byPath.get(path) ?? []), comment]);
  }
  const patches = new Map<string, Patch>();
  await Promise.all(
    [...byPath].map(async ([path, comments]) => {
      let lines: string[] | undefined;
      try {
        lines = (await window.api.file.read(absolutePath(path))).content.split(/\r?\n/);
      } catch {
        lines = undefined;
      }
      for (const comment of comments) {
        const patch = lines ? anchorPatch(comment, lines) : comment.detached ? undefined : { detached: true };
        if (patch) patches.set(comment.id, patch);
      }
    }),
  );
  if (patches.size > 0) useReviewStore.getState().updateComments(patches);
}

let anchorsRequested = false;

/** The gutter icons and live tracking need Monaco: load them only once a text file tab is open. */
function maybeLoadAnchors(): void {
  if (anchorsRequested || useReviewStore.getState().stack.length === 0) return;
  const textTabOpen = useEditorStore
    .getState()
    .tabs.some((tab) => tab.uri.startsWith('file:') && !isBinaryPreviewPath(tab.path));
  if (!textTabOpen) return;
  anchorsRequested = true;
  void import('../vscode/servicesReady')
    .then(({ loadAfterVscodeServices }) => loadAfterVscodeServices(() => import('./stackAnchors')))
    .then(({ installStackAnchors }) => installStackAnchors())
    .catch((error: unknown) => {
      anchorsRequested = false;
      console.error('Could not load comment anchors', error);
    });
}

/** Loads the stack of each workspace the window opens and saves it as it changes. */
export function installStackSync(): () => void {
  let root: string | null = null;
  let saved: StackedComment[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    const { stack, stackRoot } = useReviewStore.getState();
    if (!stackRoot || stack === saved) return;
    const previous = saved;
    saved = stack;
    void saveStack(stackRoot, stack, previous);
  };

  const load = (nextRoot: string | null) => {
    if (nextRoot === root) return;
    flush();
    root = nextRoot;
    useReviewStore.getState().loadStack(nextRoot ?? '', []);
    saved = useReviewStore.getState().stack;
    if (!nextRoot) return;
    void loadStack(nextRoot).then((comments) => {
      if (disposed || root !== nextRoot) return;
      // Comments made while loading join the saved ones (and get saved with them).
      const loadedIds = new Set(comments.map((comment) => comment.id));
      const early = useReviewStore.getState().stack.filter((comment) => !loadedIds.has(comment.id));
      useReviewStore.getState().loadStack(nextRoot, comments);
      saved = useReviewStore.getState().stack;
      if (early.length > 0) useReviewStore.setState({ stack: [...comments, ...early] });
      maybeLoadAnchors();
    });
  };

  // Not loaded yet: an empty root means "nothing to save".
  useReviewStore.setState({ stackRoot: null });
  load(useEditorStore.getState().workspace?.rootPath ?? null);
  const stopEditor = useEditorStore.subscribe((state, previous) => {
    if (state.workspace?.rootPath !== previous.workspace?.rootPath) load(state.workspace?.rootPath ?? null);
    if (state.tabs !== previous.tabs) maybeLoadAnchors();
  });
  const stopReview = useReviewStore.subscribe((state, previous) => {
    if (state.stack === previous.stack || !state.stackRoot || state.stackRoot !== root) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, saveDelayMs);
    maybeLoadAnchors();
  });
  window.addEventListener('beforeunload', flush);
  return () => {
    flush();
    disposed = true;
    stopEditor();
    stopReview();
    window.removeEventListener('beforeunload', flush);
  };
}
