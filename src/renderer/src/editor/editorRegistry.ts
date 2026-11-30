import * as monaco from '@codingame/monaco-vscode-editor-api';
import { useEditorStore } from '../store/useEditorStore';
import { editorOptions, setSoftWrapEnabled } from './editorOptions';
import { activeGroupContent } from './groupContent';
import { updateGitGutter } from './gitGutter';

/** One Monaco editor per editor group. The store's active group decides which one commands target. */
const editors = new Map<string, monaco.editor.IStandaloneCodeEditor>();
/** Read-only diff editors (git changes tabs), for find. */
const diffEditors = new Map<string, monaco.editor.IStandaloneDiffEditor>();
const pendingReveals = new Map<string, { uri: string; position: monaco.IPosition }>();

/**
 * The editor keyboard commands act on: the active group's, and only while its
 * source is visible. A group showing a preview, terminal or image has none, so
 * commands never fall through to an editor in another split.
 */
export function getActiveCodeEditor(): monaco.editor.IStandaloneCodeEditor | undefined {
  const { groupId, kind } = activeGroupContent();
  return kind === 'source' ? editors.get(groupId) : undefined;
}

/**
 * The editor Ctrl+F / F3 act on: the active source editor, or in a changes tab
 * the side of the diff that has focus (the modified side by default).
 */
export function getActiveFindEditor(): monaco.editor.ICodeEditor | undefined {
  const { groupId, kind } = activeGroupContent();
  if (kind !== 'diff') return getActiveCodeEditor();
  const diffEditor = diffEditors.get(groupId);
  if (!diffEditor) return undefined;
  const original = diffEditor.getOriginalEditor();
  return original.hasTextFocus() ? original : diffEditor.getModifiedEditor();
}

/** The owner disposes the diff editor; the registry only forgets it. */
export function registerDiffEditor(groupId: string, editor: monaco.editor.IStandaloneDiffEditor): () => void {
  diffEditors.set(groupId, editor);
  return () => {
    if (diffEditors.get(groupId) === editor) diffEditors.delete(groupId);
  };
}

/** Editors currently attached to the model of `uri` (several splits can show one file). */
export function editorsShowing(uri: string): monaco.editor.IStandaloneCodeEditor[] {
  return [...editors.values()].filter((editor) => editor.getModel()?.uri.toString() === uri);
}

export function getEditorForGroup(groupId: string): monaco.editor.IStandaloneCodeEditor | undefined {
  return editors.get(groupId);
}

export function hasEditorForGroup(groupId: string): boolean {
  return editors.has(groupId);
}

export function registerEditor(groupId: string, editor: monaco.editor.IStandaloneCodeEditor): void {
  editors.set(groupId, editor);
}

export function unregisterEditor(groupId: string): void {
  editors.get(groupId)?.dispose();
  editors.delete(groupId);
}

export function getEditorGroupId(editor: monaco.editor.ICodeEditor): string | undefined {
  for (const [groupId, candidate] of editors) {
    if (candidate === editor) return groupId;
  }
  return undefined;
}

export function setPendingReveal(groupId: string, uri: string, position: monaco.IPosition): void {
  pendingReveals.set(groupId, { uri, position });
}

export function getPendingReveal(groupId: string): { uri: string; position: monaco.IPosition } | undefined {
  return pendingReveals.get(groupId);
}

export function clearPendingReveal(groupId: string): void {
  pendingReveals.delete(groupId);
}

export function revealPosition(
  editor: monaco.editor.IStandaloneCodeEditor,
  position: monaco.IPosition,
  scrollType = monaco.editor.ScrollType.Immediate,
): void {
  editor.setPosition(position);
  editor.revealPositionInCenter(position, scrollType);
}

export function setEditorsFontFamily(fontFamily: string): void {
  editorOptions.fontFamily = fontFamily;
  for (const editor of editors.values()) {
    editor.updateOptions({ fontFamily });
  }
}

export function setEditorsFontSize(fontSize: number): void {
  editorOptions.fontSize = fontSize;
  for (const editor of editors.values()) {
    editor.updateOptions({ fontSize });
  }
}

export function setEditorsTabSize(tabSize: number): void {
  editorOptions.tabSize = tabSize;
  for (const editor of editors.values()) {
    editor.updateOptions({ tabSize, insertSpaces: true, detectIndentation: false });
  }
}

export function setEditorsWordWrap(enabled: boolean): void {
  setSoftWrapEnabled(enabled);
  for (const editor of editors.values()) {
    editor.updateOptions({ wordWrap: enabled ? 'on' : 'off' });
  }
}


export function refreshVisibleGitGuttersForUri(uri: string): void {
  const tab = useEditorStore.getState().tabs.find((candidate) => candidate.uri === uri);
  if (!tab) return;
  for (const editor of editors.values()) {
    if (editor.getModel()?.uri.toString() === uri) void updateGitGutter(editor, tab);
  }
}

export function refreshVisibleGitGuttersForPath(path: string): void {
  const tabs = useEditorStore.getState().tabs.filter((tab) => tab.path === path);
  for (const editor of editors.values()) {
    const model = editor.getModel();
    const tab = tabs.find((candidate) => candidate.uri === model?.uri.toString());
    if (tab) void updateGitGutter(editor, tab);
  }
}

export function refreshVisibleGitGutters(): void {
  const { tabs } = useEditorStore.getState();
  for (const editor of editors.values()) {
    const uri = editor.getModel()?.uri.toString();
    const tab = tabs.find((candidate) => candidate.uri === uri);
    if (tab) void updateGitGutter(editor, tab);
  }
}
