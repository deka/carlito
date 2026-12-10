import { useSyncExternalStore } from 'react';

let version = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

/** Whether a workspace change is inside git's metadata (HEAD, the index, refs…). */
export function isGitMetadataPath(path: string): boolean {
  return path.split(/[\\/]/).includes('.git');
}

/**
 * HEAD or the index may have changed (stage, unstage, commit, checkout…). One
 * git command writes several files under `.git`: views reload once they settle.
 */
export function notifyGitStateChanged(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    version += 1;
    for (const listener of listeners) listener();
  }, 150);
}

/** Calls `listener` after each settled git state change; returns the unsubscribe function. */
export function onGitStateChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A number that changes after each settled git state change: a dependency for views showing git versions. */
export function useGitStateVersion(): number {
  return useSyncExternalStore(onGitStateChanged, () => version);
}
