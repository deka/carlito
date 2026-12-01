/**
 * Where stacked comments survive a restart: their text in localStorage (per
 * workspace root, outside the repository), their captures in IndexedDB (too
 * big for localStorage's few megabytes). Sent comments stay, with their
 * thread, until cleared. Nothing is kept once a comment is removed.
 */
import { stackMaxAgeMs, type CommentReply, type CommentStatus, type ReviewTarget, type StackedComment } from './useReviewStore';

const commentsKey = 'carlito.review.stack';
const dbName = 'carlito-review';
const imageStore = 'images';

interface StoredComment {
  id: string;
  target: ReviewTarget;
  message: string;
  hasImage: boolean;
  createdAt: number;
  detached?: boolean;
  status?: CommentStatus;
  thread?: CommentReply[];
  error?: string;
}

type StoredByRoot = Record<string, StoredComment[]>;

function isStoredComment(value: unknown): value is StoredComment {
  if (!value || typeof value !== 'object') return false;
  const comment = value as Partial<StoredComment>;
  return (
    typeof comment.id === 'string' &&
    typeof comment.message === 'string' &&
    typeof comment.createdAt === 'number' &&
    Boolean(comment.target) &&
    typeof comment.target === 'object'
  );
}

function readAll(): StoredByRoot {
  try {
    const parsed = JSON.parse(localStorage.getItem(commentsKey) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: StoredByRoot = {};
    for (const [root, comments] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(comments)) result[root] = comments.filter(isStoredComment);
    }
    return result;
  } catch {
    return {};
  }
}

function writeAll(all: StoredByRoot): void {
  try {
    localStorage.setItem(commentsKey, JSON.stringify(all));
  } catch (error) {
    console.error('Could not save the comment stack', error);
  }
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(imageStore);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function withImages<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(imageStore, mode);
    const request = run(transaction.objectStore(imageStore));
    transaction.oncomplete = () => resolve(request ? request.result : undefined);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('Transaction aborted'));
  });
}

/**
 * The stack saved for `root`, captures included, without the comments past
 * their 7 days. Captures nobody references any more (any workspace) are swept.
 */
export async function loadStack(root: string): Promise<StackedComment[]> {
  const all = readAll();
  const now = Date.now();
  const fresh = (all[root] ?? []).filter((comment) => now - comment.createdAt < stackMaxAgeMs);
  if (fresh.length !== (all[root] ?? []).length) {
    if (fresh.length > 0) all[root] = fresh;
    else delete all[root];
    writeAll(all);
  }
  const images = new Map<string, string>();
  try {
    const keys = ((await withImages('readonly', (store) => store.getAllKeys())) ?? []).map(String);
    const referenced = new Set(Object.values(all).flat().filter((comment) => comment.hasImage).map((comment) => comment.id));
    const orphans = keys.filter((key) => !referenced.has(key));
    if (orphans.length > 0) await withImages('readwrite', (store) => orphans.forEach((key) => store.delete(key)));
    for (const comment of fresh) {
      if (!comment.hasImage) continue;
      const dataUrl = await withImages<unknown>('readonly', (store) => store.get(comment.id));
      if (typeof dataUrl === 'string') images.set(comment.id, dataUrl);
    }
  } catch (error) {
    console.error('Could not read the comment captures', error);
  }
  return fresh.map(({ hasImage: _hasImage, ...comment }) => ({
    ...comment,
    // A turn cut short by the restart: its session is gone, so the comment waits to be sent again.
    ...(comment.status === 'sent' ? { status: undefined, error: 'Carlito restarted before the agent finished.' } : {}),
    imageDataUrl: images.get(comment.id) ?? null,
  }));
}

/**
 * Saves `root`'s stack. Re-reads the other workspaces' stacks first: another
 * window may have just changed one. `previous` is what was saved last, to add
 * and drop only the captures that changed.
 */
export async function saveStack(root: string, stack: StackedComment[], previous: StackedComment[]): Promise<void> {
  const all = readAll();
  const stored: StoredComment[] = stack.map(({ imageDataUrl, ...comment }) => ({ ...comment, hasImage: Boolean(imageDataUrl) }));
  if (stored.length > 0) all[root] = stored;
  else delete all[root];
  writeAll(all);

  const before = new Map(previous.map((comment) => [comment.id, comment.imageDataUrl]));
  const after = new Map(stack.map((comment) => [comment.id, comment.imageDataUrl]));
  const added = [...after].filter(([id, image]) => image && before.get(id) !== image);
  const removed = [...before].filter(([id, image]) => image && !after.get(id)).map(([id]) => id);
  if (added.length === 0 && removed.length === 0) return;
  try {
    await withImages('readwrite', (store) => {
      for (const [id, image] of added) store.put(image, id);
      for (const id of removed) store.delete(id);
    });
  } catch (error) {
    console.error('Could not save the comment captures', error);
  }
}
