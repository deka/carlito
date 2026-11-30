import { useEffect, useRef } from 'react';
import * as monaco from '@codingame/monaco-vscode-editor-api';
import { activeTabInGroup, isActiveGroup, useEditorStore } from '../store/useEditorStore';
import { updateGitGutter } from './gitGutter';
import { getModel } from './models';
import {
  clearPendingReveal,
  getEditorForGroup,
  getPendingReveal,
  revealPosition,
} from './editorRegistry';

export function useActiveEditorModel({
  groupId,
  activeTabId,
  editorVersion,
}: {
  groupId: string;
  activeTabId: string | undefined;
  editorVersion: number;
}): void {
  const viewStates = useRef(new Map<string, monaco.editor.ICodeEditorViewState | null>());
  const currentUri = useRef<string | null>(null);

  useEffect(() => {
    const editor = getEditorForGroup(groupId);
    if (!editor) return;
    const tab = activeTabInGroup(groupId);
    const actualModelUri = editor.getModel()?.uri.toString() ?? null;
    if (currentUri.current && actualModelUri === currentUri.current) {
      viewStates.current.set(currentUri.current, editor.saveViewState());
    }
    currentUri.current = tab?.uri ?? null;
    const model = tab ? (getModel(tab.uri) ?? null) : null;
    editor.setModel(model);
    requestAnimationFrame(() => editor.layout());
    if (tab && model && model.getLanguageId() !== tab.languageId) {
      useEditorStore.getState().setTabLanguage(tab.uri, model.getLanguageId());
    }
    if (tab) {
      editor.restoreViewState(viewStates.current.get(tab.uri) ?? null);
      const pendingReveal = getPendingReveal(groupId);
      if (pendingReveal?.uri === tab.uri) {
        revealPosition(editor, pendingReveal.position);
        clearPendingReveal(groupId);
      }
      void updateGitGutter(editor, tab);
      // Only the active group takes focus: a split re-rendering in the background
      // (e.g. after a tab was dragged out of it) must not steal the active group.
      if (isActiveGroup(groupId)) editor.focus();
    }
  }, [groupId, activeTabId, editorVersion]);
}
