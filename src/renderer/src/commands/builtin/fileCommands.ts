import { isBinaryPreviewPath } from '@shared/image-types';
import { getEditor } from '../../editor/editorRegistry';
import { getModel, getOrCreateModel } from '../../editor/models';
import { closeTabWithPrompt, saveActiveTab, saveAllTabs } from '../../editor/saveActions';
import { ensureLanguageClient } from '../../lsp/LanguageClientService';
import { activeTab, useEditorStore } from '../../store/useEditorStore';
import { usePinnedFilesStore } from '../../store/usePinnedFilesStore';
import { registerCommand } from '../registry';
import { relativePath, rootFor, titleFromPath } from './pathUtils';
import { isTerminalUri } from '../../terminal/terminalTabs';
import { flushRichEdits } from '../../markdown/pendingRichEdits';

function nextUntitledTitle(): string {
  const tabs = useEditorStore.getState().tabs;
  for (let index = 1; ; index += 1) {
    const title = `Untitled-${index}`;
    if (!tabs.some((tab) => tab.title === title && tab.uri.startsWith('untitled:'))) return title;
  }
}

function newFile(): void {
  const title = nextUntitledTitle();
  const uri = `untitled:${title}`;
  getOrCreateModel(uri, '', 'plaintext');
  useEditorStore.getState().openFile({ uri, path: title, languageId: 'plaintext', title });
}

async function openFile(): Promise<void> {
  const file = await window.api.file.openDialog();
  if (!file) return;
  const preview = isBinaryPreviewPath(file.path);
  if (!preview) getOrCreateModel(file.uri, file.content, file.languageId);
  if (!useEditorStore.getState().workspace) {
    useEditorStore.getState().setWorkspace(rootFor(file.path));
  }
  const { rootUri } = useEditorStore.getState().workspace ?? rootFor(file.path);
  useEditorStore.getState().openFile({
    uri: file.uri,
    path: file.path,
    languageId: file.languageId,
    title: titleFromPath(file.path),
  });
  if (preview) return;
  await ensureLanguageClient(file.languageId, rootUri, file.uri).catch((error) => console.error(error));
}

async function saveFile(): Promise<void> {
  await saveActiveTab();
}

async function saveAs(): Promise<void> {
  const tab = activeTab();
  if (!tab || isTerminalUri(tab.uri)) return;
  flushRichEdits(tab.uri);
  const model = getModel(tab.uri);
  // Image previews have no text model; don't write an empty copy.
  if (!model && !tab.uri.startsWith('untitled:')) return;
  const content = model?.getValue() ?? '';
  const result = await window.api.file.saveAsDialog({ content, suggestedName: tab.title });
  if (!result) return;
  const { markModelSaved, replaceModelUri } = await import('../../editor/models');
  const nextModel = replaceModelUri(tab.uri, result.uri, content, result.languageId);
  markModelSaved(nextModel);
  getEditor()?.setModel(nextModel);
  useEditorStore.getState().markSaved(tab.uri, result);
}

/** Pin or unpin the active tab's file in the Explorer's Pinned section. */
function togglePinActiveFile(): void {
  const tab = activeTab();
  const workspace = useEditorStore.getState().workspace;
  if (!tab || !workspace || !tab.uri.startsWith('file:')) return;
  // Only workspace files: the window can't reopen outside paths after a restart.
  if (relativePath(tab.path, workspace.rootPath) === tab.path) return;
  usePinnedFilesStore.getState().togglePin(workspace.rootPath, tab.path);
}

export function registerFileCommands(): void {
  registerCommand({ id: 'file.new', title: 'New File', keybinding: 'Ctrl+N', run: newFile });
  registerCommand({ id: 'file.open', title: 'Open File', keybinding: 'Ctrl+O', run: openFile });
  registerCommand({ id: 'file.save', title: 'Save', keybinding: 'Ctrl+S', run: saveFile });
  registerCommand({ id: 'file.saveAll', title: 'Save All', keybinding: 'Ctrl+Alt+S', run: saveAllTabs });
  registerCommand({ id: 'file.saveAs', title: 'Save As', keybinding: 'Ctrl+Shift+S', run: saveAs });
  registerCommand({ id: 'file.togglePin', title: 'Pin/Unpin Active File', run: togglePinActiveFile });
  registerCommand({
    id: 'tab.close',
    title: 'Close Tab',
    keybinding: 'Ctrl+W',
    run: () => {
      const tab = activeTab();
      if (tab) void closeTabWithPrompt(tab);
    },
  });
}
