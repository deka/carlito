import { useEffect, useState } from 'react';

export interface Loaded<T> {
  value?: T;
  error?: string;
}

/** Decoded byte size of a base64 data URL, without decoding it. */
export function dataUrlByteSize(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function ipcErrorMessage(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/**
 * Image data for `path` read by `load` (a stable, module-level function),
 * reloaded when the workspace reports a change to that file or one it cannot
 * attribute to a single file, and whenever `reloadKey` changes.
 */
export function useImageData<T>(
  path: string | undefined,
  load: (path: string) => Promise<T>,
  reloadKey?: unknown,
): Loaded<T> {
  const [loaded, setLoaded] = useState<Loaded<T>>({});
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    setLoaded({});
    if (!path) return;
    return window.api.workspace.onChanged((event) => {
      if (!event.path || event.path === path) setRevision((value) => value + 1);
    });
  }, [path]);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    load(path)
      .then((value) => {
        if (!cancelled) setLoaded({ value });
      })
      .catch((reason: unknown) => {
        if (!cancelled) setLoaded({ error: `Cannot preview image: ${ipcErrorMessage(reason)}` });
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision, load, reloadKey]);

  return loaded;
}
