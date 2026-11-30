import { lazy, Suspense } from 'react';
import { groupContentKind } from '../editor/groupContent';
import { useIsInlinePreviewed } from '../preview/inlinePreviewStore';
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
const TerminalView = lazy(() => import('./TerminalView').then((module) => ({ default: module.TerminalView })));
const MarkdownPreview = lazy(() => import('./MarkdownPreview').then((module) => ({ default: module.MarkdownPreview })));
const ImagePreview = lazy(() => import('./preview/ImagePreview').then((module) => ({ default: module.ImagePreview })));
const PdfPreview = lazy(() => import('./preview/PdfPreview').then((module) => ({ default: module.PdfPreview })));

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
  function activate(): void {
    if (!isActiveGroup(groupId)) useEditorStore.getState().setActiveGroup(groupId);
  }

  function content() {
    switch (kind) {
      case 'diff':
        return <GitDiffEditor groupId={groupId} />;
      case 'terminal':
        return <TerminalView groupId={groupId} />;
      case 'markdown-preview':
        return <MarkdownPreview groupId={groupId} />;
      case 'image':
        return <ImagePreview groupId={groupId} />;
      case 'pdf':
        return <PdfPreview groupId={groupId} />;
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
    </section>
  );
}
