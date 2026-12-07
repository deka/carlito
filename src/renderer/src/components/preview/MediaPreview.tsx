import { isAudioPath } from '@shared/media-types';
import { useEffect, useState } from 'react';
import { pathToLocalResourceUrl } from '../../markdown/markdownPathUtils';
import { useEditorStore } from '../../store/useEditorStore';

interface Props {
  groupId: string;
}

/** Bumps when the file at `path` changes on disk, so the player reloads it. */
function useFileRevision(path: string | undefined): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    return window.api.workspace.onChanged((event) => {
      // Only the file itself: a reload restarts playback.
      if (event.path === path) setRevision((value) => value + 1);
    });
  }, [path]);
  return revision;
}

/**
 * Full-tab audio/video preview, played by Chromium's built-in player. The file
 * streams through the `carlo-file` protocol, which serves byte ranges so
 * seeking works without loading the whole file.
 */
export function MediaPreview({ groupId }: Props) {
  const path = useEditorStore((state) => {
    const activeTabId = state.groups.find((group) => group.id === groupId)?.activeTabId;
    return state.tabs.find((candidate) => candidate.id === activeTabId)?.path;
  });
  const remoteHost = useEditorStore((state) => state.workspace?.remote?.host);
  const revision = useFileRevision(path);
  const [error, setError] = useState(false);

  useEffect(() => setError(false), [path, revision]);

  if (!path) return <div className="media-preview" />;
  // The player streams from this machine's disk: not for files on an SSH host yet.
  if (remoteHost) {
    return (
      <div className="media-preview">
        <div className="media-preview-error">
          <span>Audio and video files on {remoteHost} cannot be played yet.</span>
        </div>
      </div>
    );
  }
  const src = `${pathToLocalResourceUrl(path)}?v=${revision}`;
  const onError = (): void => setError(true);

  return (
    <div className="media-preview">
      {error ? (
        <div className="media-preview-error">
          <span>Cannot play this file: its format or codec is not supported.</span>
          <button type="button" onClick={() => void window.api.file.openDefault(path).catch(console.error)}>
            Open with default app
          </button>
        </div>
      ) : isAudioPath(path) ? (
        <audio key={src} className="media-preview-audio" src={src} controls preload="metadata" onError={onError} />
      ) : (
        <video key={src} className="media-preview-video" src={src} controls preload="metadata" onError={onError} />
      )}
    </div>
  );
}
