import { create } from 'zustand';

/** Pinned file paths per workspace root, in pin order. */
type PinsByRoot = Record<string, string[]>;

const storageKey = 'carlo.pinnedFiles';

function readStorage(): PinsByRoot {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const pins: PinsByRoot = {};
    for (const [root, paths] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(paths)) continue;
      const valid = paths.filter((path): path is string => typeof path === 'string' && path.length > 0);
      if (valid.length > 0) pins[root] = [...new Set(valid)];
    }
    return pins;
  } catch {
    return {};
  }
}

function writeStorage(pins: PinsByRoot): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(pins));
  } catch {
    // Ignore storage failures. Pins are a convenience only.
  }
}

/** True when `path` is `target` or lies inside the directory `target`. */
function isSameOrInside(path: string, target: string): boolean {
  return path === target || path.startsWith(`${target}/`) || path.startsWith(`${target}\\`);
}

interface PinnedFilesState {
  pinsByRoot: PinsByRoot;
  togglePin: (rootPath: string, path: string) => void;
  unpin: (rootPath: string, path: string) => void;
  /** Follow a rename/move of a file or folder made from the Explorer. */
  renamePath: (rootPath: string, oldPath: string, newPath: string) => void;
  /** Drop pins of a deleted file, or of every file under a deleted folder. */
  removePath: (rootPath: string, path: string) => void;
}

export const usePinnedFilesStore = create<PinnedFilesState>((set) => {
  // Windows share localStorage: re-read before every write so one window
  // doesn't overwrite pins another window just changed.
  function update(rootPath: string, change: (paths: string[]) => string[]): void {
    const pins = readStorage();
    const current = pins[rootPath] ?? [];
    const next = [...new Set(change(current))];
    if (next.length === current.length && next.every((path, index) => path === current[index])) return;
    if (next.length > 0) pins[rootPath] = next;
    else delete pins[rootPath];
    writeStorage(pins);
    set({ pinsByRoot: pins });
  }

  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) set({ pinsByRoot: readStorage() });
  });

  return {
    pinsByRoot: readStorage(),
    togglePin: (rootPath, path) =>
      update(rootPath, (paths) => (paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path])),
    unpin: (rootPath, path) => update(rootPath, (paths) => paths.filter((p) => p !== path)),
    renamePath: (rootPath, oldPath, newPath) =>
      update(rootPath, (paths) =>
        paths.map((p) => (isSameOrInside(p, oldPath) ? `${newPath}${p.slice(oldPath.length)}` : p)),
      ),
    removePath: (rootPath, path) => update(rootPath, (paths) => paths.filter((p) => !isSameOrInside(p, path))),
  };
});

const noPins: string[] = [];

/** Pinned paths of the given workspace (stable empty array when none). */
export function usePinnedPaths(rootPath: string | undefined): string[] {
  return usePinnedFilesStore((state) => (rootPath ? state.pinsByRoot[rootPath] : undefined) ?? noPins);
}

export function isPinned(rootPath: string | undefined, path: string): boolean {
  return rootPath ? (usePinnedFilesStore.getState().pinsByRoot[rootPath]?.includes(path) ?? false) : false;
}
