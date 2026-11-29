import { create } from 'zustand';

/** File paths per workspace root, in insertion order. */
type PathsByRoot = Record<string, string[]>;

/** Pinned files, in pin order. */
const pinsKey = 'carlo.pinnedFiles';
/** Pinned files the user wants opened in preview mode (a subset of the pins). */
const previewKey = 'carlo.pinnedPreview';

function readStorage(key: string): PathsByRoot {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: PathsByRoot = {};
    for (const [root, paths] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(paths)) continue;
      const valid = paths.filter(
        (path): path is string => typeof path === 'string' && path.length > 0,
      );
      if (valid.length > 0) result[root] = [...new Set(valid)];
    }
    return result;
  } catch {
    return {};
  }
}

function writeStorage(key: string, value: PathsByRoot): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage failures. Pins are a convenience only.
  }
}

/** True when `path` is `target` or lies inside the directory `target`. */
function isSameOrInside(path: string, target: string): boolean {
  return path === target || path.startsWith(`${target}/`) || path.startsWith(`${target}\\`);
}

function samePaths(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((path, index) => path === b[index]);
}

type PathsChange = (paths: string[]) => string[];

interface PinnedFilesState {
  pinsByRoot: PathsByRoot;
  previewByRoot: PathsByRoot;
  togglePin: (rootPath: string, path: string) => void;
  unpin: (rootPath: string, path: string) => void;
  /** Remember whether a pinned file opens in preview mode from the Pinned section. */
  togglePreview: (rootPath: string, path: string) => void;
  /** Follow a rename/move of a file or folder made from the Explorer. */
  renamePath: (rootPath: string, oldPath: string, newPath: string) => void;
  /** Drop pins of a deleted file, or of every file under a deleted folder. */
  removePath: (rootPath: string, path: string) => void;
}

export const usePinnedFilesStore = create<PinnedFilesState>((set) => {
  // Windows share localStorage: re-read before every write so one window
  // doesn't overwrite pins another window just changed.
  function update(key: string, rootPath: string, change: PathsChange): PathsByRoot {
    const all = readStorage(key);
    const current = all[rootPath] ?? [];
    const next = [...new Set(change(current))];
    if (samePaths(next, current)) return all;
    if (next.length > 0) all[rootPath] = next;
    else delete all[rootPath];
    writeStorage(key, all);
    return all;
  }

  /** Apply `changePins` to the pins; preview flags follow and never outlive their pin. */
  function updatePins(
    rootPath: string,
    changePins: PathsChange,
    changePreview: PathsChange = (p) => p,
  ): void {
    const pinsByRoot = update(pinsKey, rootPath, changePins);
    const pinned = pinsByRoot[rootPath] ?? [];
    const previewByRoot = update(previewKey, rootPath, (paths) =>
      changePreview(paths).filter((path) => pinned.includes(path)),
    );
    set({ pinsByRoot, previewByRoot });
  }

  window.addEventListener('storage', (event) => {
    if (event.key === pinsKey) set({ pinsByRoot: readStorage(pinsKey) });
    if (event.key === previewKey) set({ previewByRoot: readStorage(previewKey) });
  });

  const rename = (oldPath: string, newPath: string) => (paths: string[]) =>
    paths.map((p) => (isSameOrInside(p, oldPath) ? `${newPath}${p.slice(oldPath.length)}` : p));

  return {
    pinsByRoot: readStorage(pinsKey),
    previewByRoot: readStorage(previewKey),
    togglePin: (rootPath, path) =>
      updatePins(rootPath, (paths) =>
        paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path],
      ),
    unpin: (rootPath, path) => updatePins(rootPath, (paths) => paths.filter((p) => p !== path)),
    togglePreview: (rootPath, path) =>
      updatePins(
        rootPath,
        (paths) => paths,
        (paths) => (paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path]),
      ),
    renamePath: (rootPath, oldPath, newPath) =>
      updatePins(rootPath, rename(oldPath, newPath), rename(oldPath, newPath)),
    removePath: (rootPath, path) =>
      updatePins(rootPath, (paths) => paths.filter((p) => !isSameOrInside(p, path))),
  };
});

const noPaths: string[] = [];

/** Pinned paths of the given workspace (stable empty array when none). */
export function usePinnedPaths(rootPath: string | undefined): string[] {
  return usePinnedFilesStore(
    (state) => (rootPath ? state.pinsByRoot[rootPath] : undefined) ?? noPaths,
  );
}

/** Pinned paths of the given workspace that open in preview mode. */
export function usePinnedPreviewPaths(rootPath: string | undefined): string[] {
  return usePinnedFilesStore(
    (state) => (rootPath ? state.previewByRoot[rootPath] : undefined) ?? noPaths,
  );
}

export function isPinned(rootPath: string | undefined, path: string): boolean {
  return rootPath
    ? (usePinnedFilesStore.getState().pinsByRoot[rootPath]?.includes(path) ?? false)
    : false;
}
