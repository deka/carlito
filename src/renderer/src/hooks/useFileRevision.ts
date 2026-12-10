import { useEffect, useState } from 'react';

/** Bumps when the file at `path` itself changes on disk; a dependency for views that reload it. */
export function useFileRevision(path: string | undefined): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    return window.api.workspace.onChanged((event) => {
      if (event.path === path) setRevision((value) => value + 1);
    });
  }, [path]);
  return revision;
}
