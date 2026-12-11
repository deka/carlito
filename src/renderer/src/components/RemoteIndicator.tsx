import { useEffect, useState } from 'react';
import { useEditorStore } from '../store/useEditorStore';

/** Not wired over SSH yet, whatever the host has installed. */
const notYetRemote = 'language servers (except JSON) and the agent';

/** Status bar item for a folder on an SSH host: where it is, what works, reconnect when lost. */
export function RemoteIndicator() {
  const workspace = useEditorStore((state) => state.workspace);
  const remote = workspace?.remote;
  const [lost, setLost] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  // Every (re)connection sets a new workspace object.
  useEffect(() => {
    setLost(null);
  }, [workspace]);

  useEffect(
    () =>
      window.api.workspace.onRemoteDisconnected((event) => {
        setLost(event.reason || 'The connection was lost.');
      }),
    [],
  );

  if (!workspace || !remote) return null;

  const missing = [
    remote.capabilities.git ? null : 'git',
    remote.capabilities.watch ? null : 'inotifywait (inotify-tools)',
  ].filter(Boolean);
  const title = lost
    ? `Disconnected from ${remote.host}: ${lost}\nClick to reconnect.`
    : [
        `${workspace.rootPath} on ${remote.host}, over SSH.`,
        `Not available on remote folders yet: ${notYetRemote}.`,
        remote.capabilities.watch
          ? null
          : 'inotifywait is not installed there: changes made outside Carlito show up when the folder is reopened.',
        remote.capabilities.search
          ? null
          : 'ripgrep (rg) is not installed there: Find in Files uses grep, which ignores .gitignore files.',
        missing.length > 0 ? `Missing on ${remote.host}: ${missing.join(', ')}.` : null,
      ]
        .filter(Boolean)
        .join('\n');

  const reconnect = async () => {
    if (!lost || reconnecting) return;
    setReconnecting(true);
    try {
      const result = await window.api.workspace.openRemote(remote.host, workspace.rootPath);
      if (result.ok) {
        setLost(null);
        useEditorStore.getState().setWorkspace(result.folder);
      } else {
        setLost(result.error);
      }
    } finally {
      setReconnecting(false);
    }
  };

  const state = reconnecting ? 'starting' : lost ? 'error' : 'running';
  return (
    <button
      className={`status-item status-button devcontainer-status devcontainer-status-${state}`}
      type="button"
      onClick={() => void reconnect()}
      title={title}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.25 3.25h11.5v7.5H2.25zM6 13.25h4M8 10.75v2.5" />
      </svg>
      <span>{reconnecting ? `Reconnecting to ${remote.host}…` : lost ? `${remote.host}: disconnected` : `SSH: ${remote.host}`}</span>
    </button>
  );
}
