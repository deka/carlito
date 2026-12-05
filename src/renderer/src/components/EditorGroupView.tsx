import { lazy, Suspense, useEffect } from 'react';
import { isBinaryPreviewPath } from '@shared/image-types';
import { groupContentKind, isSearchablePreview } from '../editor/groupContent';
import { pathFromGitDiffUri } from '../git/diffTabs';
import { useIsInlinePreviewed } from '../preview/inlinePreviewStore';
import { usePreviewFindStore } from '../preview/previewFindStore';
import { isActiveGroup, useActiveTabInGroup, useEditorStore } from '../store/useEditorStore';
import { loadAfterVscodeServices } from '../vscode/servicesReady';
import { InlinePreview } from './preview/InlinePreviewOverlay';
import { TabBar } from './TabBar';
import { WelcomeScreen } from './WelcomeScreen';

const MonacoEditor = lazy(() =>
  loadAfterVscodeServices(() => import('../editor/MonacoEditor')).then((module) => ({ default: module.MonacoEditor })),
);
const GitDiffEditor = lazy(() =>
  loadAfterVscodeServices(() => import('../editor/GitDiffEditor')).then((module) => ({ default: module.GitDiffEditor })),
);
const BinaryDiffView = lazy(() => import('./preview/BinaryViews').then((module) => ({ default: module.BinaryDiffView })));
const BinaryFileView = lazy(() => import('./preview/BinaryViews').then((module) => ({ default: module.BinaryFileView })));
const TerminalView = lazy(() => import('./TerminalView').then((module) => ({ default: module.TerminalView })));
const MarkdownPreview = lazy(() => import('./MarkdownPreview').then((module) => ({ default: module.MarkdownPreview })));
const ImagePreview = lazy(() => import('./preview/ImagePreview').then((module) => ({ default: module.ImagePreview })));
const PdfPreview = lazy(() => import('./preview/PdfPreview').then((module) => ({ default: module.PdfPreview })));
const MediaPreview = lazy(() => import('./preview/MediaPreview').then((module) => ({ default: module.MediaPreview })));
const PreviewFindBar = lazy(() => import('./preview/PreviewFindBar').then((module) => ({ default: module.PreviewFindBar })));

interface Props {
  groupId: string;
  /** Mount Monaco ahead of the first file so opening one is instant. */
  warmEditor: boolean;
}

/**
 * One split of the main area. The group, not each view, owns activation: a
 * pointer press or focus entering it makes it the active group, so keyboard
 * commands follow the split the user last clicked or focused. Iframes (HTML,
 * PDF) swallow pointer events and only activate it once they take focus.
 */
export function EditorGroupView({ groupId, warmEditor }: Props) {
  const tab = useActiveTabInGroup(groupId);
  const inlinePreviewed = useIsInlinePreviewed(groupId, tab);
  const kind = groupContentKind(tab, inlinePreviewed);
  const findOpen = usePreviewFindStore((state) => state.groupId === groupId);
  const showFindBar = findOpen && isSearchablePreview(kind, tab);

  // The find bar belongs to the document it was opened on.
  useEffect(() => {
    const find = usePreviewFindStore.getState();
    if (find.groupId === groupId) find.close();
  }, [groupId, tab?.id, kind]);

  function activate(): void {
    if (!isActiveGroup(groupId)) useEditorStore.getState().setActiveGroup(groupId);
  }

  function content() {
    switch (kind) {
      case 'diff':
        // Images, PDFs and media are never decoded as text: no Monaco diff for them.
        return tab && isBinaryPreviewPath(pathFromGitDiffUri(tab.uri)) ? (
          <BinaryDiffView groupId={groupId} />
        ) : (
          <GitDiffEditor groupId={groupId} />
        );
      case 'terminal':
        return <TerminalView groupId={groupId} />;
      case 'markdown-preview':
        return <MarkdownPreview groupId={groupId} />;
      case 'image':
        return <ImagePreview groupId={groupId} />;
      case 'pdf':
        return <PdfPreview groupId={groupId} />;
      case 'media':
        return <MediaPreview groupId={groupId} />;
      case 'binary':
        return <BinaryFileView groupId={groupId} />;
      case 'empty':
      case 'source':
      case 'inline-preview':
        // Until warmEditor, an empty group shows only the welcome screen; afterwards
        // Monaco mounts behind it so the first file opens instantly.
        if (!tab && !warmEditor) {
          return (
            <div className="editor-stack">
              <WelcomeScreen />
            </div>
          );
        }
        return (
          <MonacoEditor groupId={groupId}>
            {tab ? null : <WelcomeScreen />}
            <InlinePreview groupId={groupId} tab={tab} />
          </MonacoEditor>
        );
    }
  }

  return (
    <section
      className="editor-group"
      data-group-id={groupId}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
    >
      <TabBar groupId={groupId} />
      <Suspense
        fallback={
          <div className="editor-stack">
            {tab ? null : <WelcomeScreen />}
          </div>
        }
      >
        {content()}
      </Suspense>
      {showFindBar ? (
        <Suspense fallback={null}>
          <PreviewFindBar groupId={groupId} />
        </Suspense>
      ) : null}
    </section>
  );
}
