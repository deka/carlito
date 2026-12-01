import { useEditorStore } from '../store/useEditorStore';

/** `path` relative to the workspace root (forward slashes), or as is when outside it. */
export function workspaceRelativePath(path: string): string {
  const root = useEditorStore.getState().workspace?.rootPath;
  const normalized = path.replaceAll('\\', '/');
  if (!root) return normalized;
  const prefix = root.replaceAll('\\', '/').replace(/\/$/, '') + '/';
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
}
