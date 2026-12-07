import type { WorkspaceFolderResult } from '@shared/file-types';
import { formatRemoteWorkspace, parseRemoteWorkspace } from '@shared/remote-types';
import { useEditorStore } from '../store/useEditorStore';

/** The current folder as written in the recent list (`ssh://host/path` for a remote one). */
export function workspaceRecentPath(
  workspace: { rootPath: string; remote?: { host: string } } | null | undefined,
): string | undefined {
  if (!workspace) return undefined;
  return workspace.remote ? formatRemoteWorkspace(workspace.remote.host, workspace.rootPath) : workspace.rootPath;
}

/** True when a folder on `host` (undefined for this machine) is on another machine than the current one. */
export function isMachineSwitch(host: string | undefined): boolean {
  const workspace = useEditorStore.getState().workspace;
  return Boolean(workspace) && workspace?.remote?.host !== host;
}

/**
 * Before opening a folder on another machine: asks about unsaved changes,
 * without closing anything yet. False if the user cancelled.
 */
export async function prepareMachineSwitch(host: string | undefined): Promise<boolean> {
  if (!isMachineSwitch(host)) return true;
  const { settleUnsavedTabs } = await import('../editor/saveActions');
  return settleUnsavedTabs();
}

/**
 * Shows `folder`, opened in this window. When it is on another machine, closes
 * every tab first: tabs are keyed by path, and the same path on two machines is
 * two different files. Call prepareMachineSwitch before opening it.
 */
export async function showOpenedFolder(folder: WorkspaceFolderResult): Promise<void> {
  if (isMachineSwitch(folder.remote?.host)) {
    const { closeAllTabsNow } = await import('../editor/saveActions');
    closeAllTabsNow();
  }
  useEditorStore.getState().setWorkspace(folder);
}

/** Switch this window to a folder from the recent list (Welcome screen, workspace menu). */
export async function openRecentWorkspace(path: string): Promise<void> {
  if (!(await prepareMachineSwitch(parseRemoteWorkspace(path)?.host))) return;
  try {
    const folder = await window.api.workspace.recent.open(path);
    if (folder) await showOpenedFolder(folder);
  } catch (error) {
    console.error('failed to open recent workspace', error);
    // Remote folders fail with a reason worth showing (host down, folder gone…).
    if (path.startsWith('ssh://')) {
      const { showRemoteFolderPicker } = await import('../quickopen/remoteFolderPicker');
      await showRemoteFolderPicker({ recentPath: path, error: remoteErrorMessage(error) });
    }
  }
}

/** Electron prefixes errors thrown by IPC handlers; keep only the handler's message. */
function remoteErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
