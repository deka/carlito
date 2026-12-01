import { useEffect, useState } from 'react';
import { ActivityBar } from './components/ActivityBar';
import { BottomPanel } from './components/BottomPanel';
import { DevcontainerOverlay } from './components/DevcontainerOverlay';
import { EditorGroupView } from './components/EditorGroupView';
import { SettingsPanel } from './components/SettingsPanel';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { titleFromState } from './components/appTitleUtils';
import { watchAgentStatus } from './agent/useAgentStore';
import { watchAgentAvailability } from './review/agentAvailability';
import { watchCommentSignals } from './review/agentSend';
import { ReviewLayer } from './review/ReviewLayer';
import { useReviewStore } from './review/useReviewStore';
import { ensureVscodeServices } from './vscode/servicesReady';
import { useKeybindings } from './hooks/useKeybindings';
import { useSidebarResize } from './hooks/useSidebarResize';
import { useWorkspaceExternalChanges } from './hooks/useWorkspaceExternalChanges';
import { useDevcontainerStore, watchDevcontainer } from './store/useDevcontainerStore';
import { useActiveTab, useEditorStore } from './store/useEditorStore';
import { useSettingsStore } from './store/useSettingsStore';
import { useThemeStore } from './store/useThemeStore';
import { useWorkbenchUiStore } from './store/useWorkbenchUiStore';

const activityBarWidth = 48;

export function App() {
  useKeybindings();
  useWorkspaceExternalChanges();
  const [warmEditor, setWarmEditor] = useState(false);
  const groupIds = useEditorStore((state) => state.groups.map((group) => group.id).join(','));
  const splitDirection = useEditorStore((state) => state.splitDirection);
  const sidebarVisible = useWorkbenchUiStore((state) => state.sidebarVisible);
  const activeGroupId = useEditorStore((state) => state.activeGroupId);
  const workspaceName = useEditorStore((state) => state.workspace?.name);
  const inDevcontainer = useDevcontainerStore((state) => state.state.status === 'running');
  useEffect(() => watchDevcontainer(), []);
  useEffect(() => watchAgentAvailability(), []);
  useEffect(() => watchAgentStatus(), []);
  useEffect(() => watchCommentSignals(), []);
  const activeTab = useActiveTab();
  const reviewMode = useReviewStore((state) => state.mode !== 'off');
  // There is no in-app title bar: the native window title carries the context.
  useEffect(() => {
    document.title = titleFromState();
  }, [activeTab?.title, activeTab?.dirty, workspaceName, activeGroupId, inDevcontainer]);
  const { sidebarWidth, pointerHandlers } = useSidebarResize({
    minWidth: 210,
    maxWidth: 560,
    storageKey: 'carlo.sidebarWidth',
    offset: activityBarWidth,
  });
  useEffect(() => {
    const unsubscribe = window.api.window.onCloseRequested(() => {
      void import('./editor/saveActions')
        .then(({ handleWindowCloseRequest }) => handleWindowCloseRequest())
        .catch(console.error);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const idleCallback = window.requestIdleCallback(() => setWarmEditor(true), { timeout: 500 });
    return () => window.cancelIdleCallback(idleCallback);
  }, []);

  useEffect(() => {
    useThemeStore.getState().setTheme(useThemeStore.getState().themeId);
    void useSettingsStore.getState().loadSettings().catch(console.error);
    void ensureVscodeServices()
      .then(async () => {
        const [{ registerBuiltinCommands }, { registerEditorOpener }, { startProblemsSync }] = await Promise.all([
          import('./commands/builtinCommands'),
          import('./editor/editorOpener'),
          import('./problems/sync'),
        ]);
        registerBuiltinCommands();
        registerEditorOpener();
        startProblemsSync();
      })
      .catch(console.error);
  }, []);
  return (
    <main
      className="app-shell"
      style={{
        gridTemplateColumns: sidebarVisible
          ? `${activityBarWidth}px ${sidebarWidth}px 4px minmax(0, 1fr)`
          : `${activityBarWidth}px 0 0 minmax(0, 1fr)`,
      }}
    >
      <ActivityBar />
      {sidebarVisible ? <Sidebar /> : null}
      {sidebarVisible ? (
        <div
          className="sidebar-resizer"
          {...pointerHandlers}
        />
      ) : null}
      <div className={`main-area${reviewMode ? ' review-mode' : ''}`}>
        <div className={`workbench split-${splitDirection}`}>
          {groupIds.split(',').map((groupId) => (
            <EditorGroupView key={groupId} groupId={groupId} warmEditor={warmEditor} />
          ))}
        </div>
        <BottomPanel />
      </div>
      <StatusBar />
      <DevcontainerOverlay />
      <SettingsPanel />
      <ReviewLayer />
    </main>
  );
}
