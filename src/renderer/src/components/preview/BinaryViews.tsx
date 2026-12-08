import { useState } from 'react';
import { isBinaryImagePath } from '@shared/image-types';
import { titleFromPath } from '../../commands/builtin/pathUtils';
import { gitDiffLabels, parseGitDiffUri } from '../../git/diffTabs';
import { useGitStateVersion } from '../../git/gitState';
import { useEditorStore } from '../../store/useEditorStore';
import { ImageViewer } from './ImageViewer';
import { dataUrlByteSize, useImageData } from './useImageDataUrl';

interface Props {
  groupId: string;
}

/** Like git: text with a NUL byte near the start is binary content. */
export function looksBinary(content: string): boolean {
  return content.slice(0, 8000).includes('\0');
}

/** Hands the file to the OS, which picks the app; reports why when it cannot. */
export function OpenWithDefaultAppButton({ path }: { path: string }) {
  const [error, setError] = useState<string | null>(null);
  const open = (): void => {
    setError(null);
    window.api.file
      .openDefault(path)
      .then((result) => setError(result.ok ? null : result.error))
      .catch(() => setError('The file no longer exists.'));
  };
  return (
    <>
      {error ? <span className="binary-diff-error">{error}</span> : null}
      <button type="button" className="preview-action" onClick={open}>
        Open with default app
      </button>
    </>
  );
}

/** Shown instead of a text diff for files that are not human-readable text. */
export function BinaryChangeNotice({ path }: { path: string }) {
  return (
    <div className="binary-diff-notice">
      <span>Binary file: its changes cannot be shown as text.</span>
      <OpenWithDefaultAppButton path={path} />
    </div>
  );
}

/** Tab of a file that is not text and that Carlito cannot preview (Office documents, archives…). */
export function BinaryFileView({ groupId }: Props) {
  const path = useEditorStore((state) => {
    const activeTabId = state.groups.find((group) => group.id === groupId)?.activeTabId;
    return state.tabs.find((candidate) => candidate.id === activeTabId)?.path;
  });
  if (!path) return <div className="editor-stack" />;
  return (
    <div className="editor-stack binary-file-view">
      <div className="binary-diff-notice">
        <span>{titleFromPath(path)} is not a text file and Carlito has no preview for it.</span>
        <OpenWithDefaultAppButton path={path} />
      </div>
    </div>
  );
}

const loadUnstagedImageDiff = (path: string) => window.api.git.imageDiff(path, false);
const loadStagedImageDiff = (path: string) => window.api.git.imageDiff(path, true);

/** Staged: HEAD → index. Otherwise: index → work tree, as in VS Code. */
function ImageDiff({ path, staged }: { path: string; staged: boolean }) {
  const gitVersion = useGitStateVersion();
  const { value, error } = useImageData(path, staged ? loadStagedImageDiff : loadUnstagedImageDiff, gitVersion);
  const labels = gitDiffLabels(staged);
  const loaded = value !== undefined;
  const side = (dataUrl: string | undefined, title: string, missingMessage: string) => (
    <ImageViewer
      key={`${path}:${title}`}
      src={dataUrl}
      alt={`${titleFromPath(path)} (${title})`}
      title={title}
      byteSize={dataUrl ? dataUrlByteSize(dataUrl) : undefined}
      error={error ?? (loaded && !dataUrl ? missingMessage : undefined)}
      decodeErrorMessage="Cannot preview image: the file could not be decoded."
      upscale={false}
    />
  );
  return (
    <div className="binary-diff-images">
      {side(value?.original, labels.original, `Not in ${labels.original}: this image is new.`)}
      {side(value?.modified, labels.modified, 'This image was deleted.')}
    </div>
  );
}

/**
 * Changes view for files Monaco cannot diff as text: images side by side, any
 * other binary file as a notice offering the OS default app.
 */
export function BinaryDiffView({ groupId }: Props) {
  const uri = useEditorStore((state) => {
    const activeTabId = state.groups.find((group) => group.id === groupId)?.activeTabId;
    return state.tabs.find((candidate) => candidate.id === activeTabId)?.uri;
  });
  if (!uri) return <div className="editor-stack" />;
  const { path, staged } = parseGitDiffUri(uri);

  const image = isBinaryImagePath(path);
  return (
    <div className="editor-stack git-diff-stack">
      <div className="git-diff-title">
        {`${titleFromPath(path)} (${gitDiffLabels(staged).modified})`}
        {image ? <OpenWithDefaultAppButton path={path} /> : null}
      </div>
      {image ? <ImageDiff path={path} staged={staged} /> : <BinaryChangeNotice path={path} />}
    </div>
  );
}
