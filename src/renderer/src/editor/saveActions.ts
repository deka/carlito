import type { CodeAction, Command, TextEdit } from 'vscode';
import type { EditorTab } from '../store/useEditorStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { activeTab, isUriOpen, useEditorStore } from '../store/useEditorStore';
import { disposeModel, getModel, isModelDirty, markModelSaved, replaceModelUri } from './models';
import { invalidateGitBaseline } from './gitGutter';
import { isTerminalUri } from '../terminal/terminalUri';
import { flushAllRichEdits, flushRichEdits } from '../markdown/pendingRichEdits';
import { sourceUriFromMarkdownPreviewUri } from '../markdown/previewTabs';

/**
 * The tab whose file a save acts on: a "preview to the side" tab saves its
 * source document, every other tab saves itself. Undefined when the preview's
 * source tab is closed: there is nothing unsaved to write.
 */
export function documentTab(tab: EditorTab): EditorTab | undefined {
  const sourceUri = sourceUriFromMarkdownPreviewUri(tab.uri);
  if (sourceUri === undefined) return tab;
  return useEditorStore.getState().tabs.find((candidate) => candidate.uri === sourceUri);
}

/** Active tab, resolved to the document a save writes. */
export function activeDocumentTab(): EditorTab | undefined {
  const tab = activeTab();
  return tab ? documentTab(tab) : undefined;
}

async function organizeImports(tab: EditorTab): Promise<void> {
  const model = getModel(tab.uri);
  if (!model) return;

  const vscode = await import('vscode');
  const lastLine = model.getLineCount();
  const range = new vscode.Range(
    0,
    0,
    lastLine - 1,
    model.getLineMaxColumn(lastLine) - 1,
  );
  const actions = await vscode.commands.executeCommand<Array<CodeAction | Command>>(
    'vscode.executeCodeActionProvider',
    vscode.Uri.parse(tab.uri),
    range,
    vscode.CodeActionKind.SourceOrganizeImports.value,
    10,
  );
  const action =
    actions?.find((candidate) => candidate instanceof vscode.CodeAction && candidate.isPreferred) ??
    actions?.[0];
  if (!action) return;

  if (action instanceof vscode.CodeAction) {
    if (action.edit && !(await vscode.workspace.applyEdit(action.edit))) {
      throw new Error('The organize imports workspace edit could not be applied');
    }
    if (action.command) {
      await vscode.commands.executeCommand(
        action.command.command,
        ...(action.command.arguments ?? []),
      );
    }
    return;
  }

  await vscode.commands.executeCommand(action.command, ...(action.arguments ?? []));
}

/** Format through the language server's edits, for a file no editor shows (e.g. saved from its side preview). */
async function formatModel(tab: EditorTab): Promise<void> {
  const model = getModel(tab.uri);
  if (!model) return;
  const vscode = await import('vscode');
  const uri = vscode.Uri.parse(tab.uri);
  const { tabSize, insertSpaces } = model.getOptions();
  const edits = await vscode.commands.executeCommand<TextEdit[]>('vscode.executeFormatDocumentProvider', uri, {
    tabSize,
    insertSpaces,
  });
  if (!edits?.length) return;
  const edit = new vscode.WorkspaceEdit();
  edit.set(uri, edits);
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error('The format workspace edit could not be applied');
  }
}

async function runActiveTabSaveActions(tab: EditorTab): Promise<void> {
  const settings = useSettingsStore.getState().config.mainView;
  if (!settings.formatOnSave && !settings.organizeImportsOnSave) return;
  if (activeDocumentTab()?.id !== tab.id) return;
  if (!getModel(tab.uri)) return;

  // Prefer an editor already showing the file (active split first, possibly under a
  // preview); never switch an editor's model. Without one, format through the model.
  const { editorsShowing, getEditorForGroup } = await import('./editorRegistry');
  const activeGroupEditor = getEditorForGroup(useEditorStore.getState().activeGroupId);
  const candidates = editorsShowing(tab.uri);
  const editor = candidates.find((candidate) => candidate === activeGroupEditor) ?? candidates[0];

  const workspace = useEditorStore.getState().workspace;
  if (workspace) {
    const { ensureLanguageClient } = await import('../lsp/LanguageClientService');
    await ensureLanguageClient(tab.languageId, workspace.rootUri, tab.uri).catch((error) =>
      console.error('Language server save actions unavailable', error),
    );
  }

  if (settings.organizeImportsOnSave) {
    await organizeImports(tab).catch((error) =>
      console.error('Organize imports on save failed', error),
    );
  }
  if (!settings.formatOnSave) return;
  if (editor) await editor.getAction('editor.action.formatDocument')?.run();
  else await formatModel(tab).catch((error) => console.error('Format on save failed', error));
}

export async function saveTab(tab: EditorTab): Promise<void> {
  // Terminal tabs have no content to save.
  if (isTerminalUri(tab.uri)) return;
  flushRichEdits(tab.uri);
  const model = getModel(tab.uri);
  // Tabs without a text model (image previews) have nothing to write: saving
  // an empty string would truncate the file on disk.
  if (!model && !tab.uri.startsWith('untitled:')) return;
  const content = model?.getValue() ?? '';
  if (tab.uri.startsWith('untitled:')) {
    const result = await window.api.file.saveAsDialog({ content, suggestedName: tab.title });
    if (!result) throw new Error('Save cancelled');
    await replaceTabModel(tab.uri, result, content);
    invalidateGitBaseline(result.path);
    useEditorStore.getState().markSaved(tab.uri, result);
    return;
  }

  await runActiveTabSaveActions(tab);
  const savedModel = getModel(tab.uri);
  // Snapshot the version with the content: edits made while writing stay unsaved.
  const savedVersion = savedModel?.getAlternativeVersionId();
  await window.api.file.save({ path: tab.path, content: savedModel?.getValue() ?? content });
  invalidateGitBaseline(tab.path);
  useEditorStore.getState().markSaved(tab.uri);
  if (savedModel && !savedModel.isDisposed()) {
    markModelSaved(savedModel, savedVersion);
    if (isModelDirty(savedModel)) useEditorStore.getState().setDirty(tab.uri, true);
  }
}

/**
 * Give the tab's text a new URI (untitled or Save As) and move every split
 * showing the old model onto the new one.
 */
export async function replaceTabModel(
  oldUri: string,
  target: { uri: string; languageId: EditorTab['languageId'] },
  content: string,
): Promise<void> {
  const { editorsShowing } = await import('./editorRegistry');
  // Collect before the old model is disposed: editors drop disposed models.
  const editors = editorsShowing(oldUri);
  const model = replaceModelUri(oldUri, target.uri, content, target.languageId);
  markModelSaved(model);
  for (const editor of editors) editor.setModel(model);
}

export async function saveActiveTab(): Promise<void> {
  const tab = activeDocumentTab();
  if (!tab) return;
  await saveTab(tab);
}

export async function saveAllTabs(): Promise<void> {
  flushAllRichEdits();
  const dirtyTabs = useEditorStore.getState().tabs.filter((tab) => tab.dirty);
  for (const tab of dirtyTabs) {
    await saveTab(tab);
  }
}

/**
 * Safety net before the unsaved-changes prompt: content identical to the file
 * on disk has nothing to lose. Any doubt (read error, untitled) keeps the prompt.
 */
async function matchesFileOnDisk(tab: EditorTab): Promise<boolean> {
  if (tab.uri.startsWith('untitled:')) return false;
  const model = getModel(tab.uri);
  if (!model) return false;
  try {
    const versionId = model.getAlternativeVersionId();
    const file = await window.api.file.read(tab.path);
    if (model.isDisposed() || model.getAlternativeVersionId() !== versionId) return false;
    if (file.content !== model.getValue()) return false;
    markModelSaved(model, versionId);
    useEditorStore.getState().setDirty(tab.uri, false);
    return true;
  } catch {
    return false;
  }
}

export async function promptToSaveTab(
  staleTab: EditorTab,
): Promise<'saved' | 'discarded' | 'cancelled'> {
  // Pending rich markdown edits may mark the tab dirty; re-read it afterwards.
  flushRichEdits(staleTab.uri);
  const tab = useEditorStore.getState().tabs.find((candidate) => candidate.id === staleTab.id) ?? staleTab;
  if (!tab.dirty) return 'discarded';
  if (await matchesFileOnDisk(tab)) return 'discarded';
  const choice = await window.api.dialog.unsavedChanges(tab.title);
  if (choice === 'cancel') return 'cancelled';
  if (choice === 'discard') return 'discarded';
  try {
    await saveTab(tab);
    return 'saved';
  } catch (error) {
    if (error instanceof Error && error.message === 'Save cancelled') return 'cancelled';
    console.error(error);
    window.alert(error instanceof Error ? error.message : `Failed to save ${tab.title}.`);
    return 'cancelled';
  }
}

export async function closeTabWithPrompt(
  tab: EditorTab,
  groupId = useEditorStore.getState().activeGroupId,
): Promise<boolean> {
  const state = useEditorStore.getState();
  const groupContainsTab = state.groups
    .find((group) => group.id === groupId)
    ?.tabIds.includes(tab.id);
  if (!groupContainsTab) return false;

  const isOpenInAnotherGroup = state.groups.some(
    (group) => group.id !== groupId && group.tabIds.includes(tab.id),
  );
  if (!isOpenInAnotherGroup) {
    const result = await promptToSaveTab(tab);
    if (result === 'cancelled') return false;
  }

  const closed = useEditorStore.getState().closeTabInGroup(tab.id, groupId);
  if (closed && !isUriOpen(closed.uri)) disposeModel(closed.uri);
  return true;
}

/**
 * Close a split: each of its tabs goes through closeTabWithPrompt (which asks
 * only for files not also open elsewhere), then the split itself. False if the
 * user cancelled; tabs closed before the cancel stay closed.
 */
export async function closeGroupWithPrompt(groupId: string): Promise<boolean> {
  const group = useEditorStore.getState().groups.find((candidate) => candidate.id === groupId);
  if (!group) return true;
  for (const tabId of [...group.tabIds]) {
    const tab = useEditorStore.getState().tabs.find((candidate) => candidate.id === tabId);
    if (tab && !(await closeTabWithPrompt(tab, groupId))) return false;
  }
  // A group emptied by its last close is already gone; an initially empty one is not.
  useEditorStore.getState().removeEmptyGroup(groupId);
  return true;
}

/** Close every tab of every group, asking about unsaved changes. False if the user cancelled. */
export async function closeAllTabsWithPrompt(): Promise<boolean> {
  flushAllRichEdits();
  for (const group of useEditorStore.getState().groups) {
    for (const tabId of [...group.tabIds]) {
      const tab = useEditorStore.getState().tabs.find((candidate) => candidate.id === tabId);
      if (tab && !(await closeTabWithPrompt(tab, group.id))) return false;
    }
  }
  return true;
}

/**
 * Asks about each unsaved tab (save, don't save, cancel) without closing any.
 * False if the user cancelled.
 */
export async function settleUnsavedTabs(): Promise<boolean> {
  flushAllRichEdits();
  for (const tab of useEditorStore.getState().tabs.filter((candidate) => candidate.dirty)) {
    if ((await promptToSaveTab(tab)) === 'cancelled') return false;
  }
  return true;
}

/** Closes every tab without asking (after settleUnsavedTabs). */
export function closeAllTabsNow(): void {
  for (const group of useEditorStore.getState().groups) {
    for (const tabId of [...group.tabIds]) {
      const closed = useEditorStore.getState().closeTabInGroup(tabId, group.id);
      if (closed && !isUriOpen(closed.uri)) disposeModel(closed.uri);
    }
  }
}

export async function handleWindowCloseRequest(): Promise<void> {
  flushAllRichEdits();
  for (const tab of useEditorStore.getState().tabs.filter((candidate) => candidate.dirty)) {
    const result = await promptToSaveTab(tab);
    if (result === 'cancelled') {
      await window.api.window.closeCancel();
      return;
    }
  }
  await window.api.window.closeProceed();
}
