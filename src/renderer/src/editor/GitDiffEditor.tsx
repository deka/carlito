import { useEffect, useMemo, useRef, useState } from 'react';
import * as monaco from '@codingame/monaco-vscode-editor-api';
import { ensureVscodeServices } from '../vscode/servicesReady';
import { editorOptions } from './editorOptions';
import { registerDiffEditor } from './editorRegistry';
import { getModel } from './models';
import { gitDiffLabels, parseGitDiffUri } from '../git/diffTabs';
import { useGitStateVersion } from '../git/gitState';
import { titleFromPath } from '../commands/builtin/pathUtils';
import { activeTabInGroup } from '../store/useEditorStore';
import { fileUriFromPath } from '../utils/uriUtils';
import { BinaryChangeNotice, looksBinary } from '../components/preview/BinaryViews';

interface Props {
  groupId: string;
}

export function GitDiffEditor({ groupId }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const tab = activeTabInGroup(groupId);
  const { path, staged } = useMemo(
    () => (tab ? parseGitDiffUri(tab.uri) : { path: undefined, staged: false }),
    [tab?.uri],
  );
  const [editorReady, setEditorReady] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // The path whose content turned out binary; keyed so another tab never inherits it.
  const [binaryPath, setBinaryPath] = useState<string | null>(null);
  const binary = binaryPath !== null && binaryPath === path;
  const gitVersion = useGitStateVersion();
  // Saving the file changes the work-tree side of an unstaged diff.
  const [savedVersion, setSavedVersion] = useState(0);
  const loadedUriRef = useRef<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || diffEditorRef.current) return;
    let disposed = false;
    let unregister: (() => void) | undefined;
    void ensureVscodeServices()
      .then(() => {
        if (disposed || !containerRef.current || diffEditorRef.current) return;
        const editor = monaco.editor.createDiffEditor(containerRef.current, {
          ...editorOptions,
          readOnly: true,
          originalEditable: false,
          renderSideBySide: true,
        });
        diffEditorRef.current = editor;
        unregister = registerDiffEditor(groupId, editor);
        setEditorReady((version) => version + 1);
        resizeObserverRef.current = new ResizeObserver(() => editor.layout());
        resizeObserverRef.current.observe(containerRef.current);
        requestAnimationFrame(() => editor.layout());
      })
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : 'Failed to load diff editor'));
    return () => {
      disposed = true;
      unregister?.();
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      const model = diffEditorRef.current?.getModel();
      model?.original.dispose();
      model?.modified.dispose();
      diffEditorRef.current?.dispose();
      diffEditorRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!path || staged) return;
    return window.api.workspace.onChanged(({ path: changed }) => {
      if (changed === path) setSavedVersion((version) => version + 1);
    });
  }, [path, staged]);

  useEffect(() => {
    const diffEditor = diffEditorRef.current;
    if (!diffEditor || !tab || !path) return;
    let cancelled = false;
    setError(null);
    void (async () => {
      // Staged Changes: HEAD → index. Changes: index → work tree, as in VS Code.
      const sides = await window.api.git.textDiff(path, staged);
      const originalContent = sides.original;
      let modifiedBinary = false;
      let modifiedContent = sides.modified ?? getModel(fileUriFromPath(path))?.getValue();
      if (modifiedContent === undefined) {
        const file = await window.api.file.read(path).catch(() => ({ content: '', binary: false }));
        modifiedContent = file.content;
        modifiedBinary = file.binary === true;
      }
      if (cancelled) return;
      // A reload of the same tab keeps the scroll position.
      const viewState = loadedUriRef.current === tab.uri ? diffEditor.saveViewState() : null;
      loadedUriRef.current = tab.uri;
      const previous = diffEditor.getModel();
      diffEditor.setModel(null);
      previous?.original.dispose();
      previous?.modified.dispose();
      // The file on disk arrives flagged; versions from git are still raw text to sniff.
      const isBinary = modifiedBinary || looksBinary(originalContent) || looksBinary(modifiedContent);
      setBinaryPath(isBinary ? path : null);
      if (isBinary) return;
      const original = monaco.editor.createModel(
        originalContent,
        tab.languageId,
        monaco.Uri.parse(`git-original:${encodeURIComponent(path)}`),
      );
      const modified = monaco.editor.createModel(
        modifiedContent,
        tab.languageId,
        monaco.Uri.parse(`git-modified:${encodeURIComponent(path)}`),
      );
      diffEditor.setModel({ original, modified });
      if (viewState) diffEditor.restoreViewState(viewState);
      requestAnimationFrame(() => diffEditor.layout());
    })().catch((loadError) => {
      if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Failed to load changes');
    });
    return () => {
      cancelled = true;
    };
  }, [tab?.uri, path, staged, editorReady, gitVersion, savedVersion]);

  return (
    <div className="editor-stack git-diff-stack">
      <div className="git-diff-title">
        {path ? `${titleFromPath(path)} (${gitDiffLabels(staged).modified})` : 'Changes'}
        {error ? <span>{error}</span> : null}
      </div>
      {/* Stays mounted while hidden: the diff editor lives in it. */}
      <div className="editor-host git-diff-host" ref={containerRef} hidden={binary} />
      {binary && path ? <BinaryChangeNotice path={path} /> : null}
    </div>
  );
}
