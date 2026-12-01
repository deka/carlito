/**
 * Monaco side of review notes: turns an editor selection, or a screen area over
 * an editor, into a note target. Loaded on demand (it pulls in Monaco).
 */
import * as monaco from '@codingame/monaco-vscode-editor-api';
import type { CapturePageRect } from '@shared/capture-types';
import { getEditorForGroup } from '../editor/editorRegistry';
import { getModel } from '../editor/models';
import { activeTabInGroup } from '../store/useEditorStore';
import type { ReviewTarget } from './useReviewStore';
import { workspaceRelativePath } from './reviewPaths';

export interface EditorSelectionTarget {
  target: ReviewTarget;
  rect: CapturePageRect;
  /** The exact selected text, for Ctrl+C. */
  selectedText: string;
  /** Identifies the selection, so review mode does not reopen a bubble on it. */
  signature: string;
}

function targetForLines(
  editor: monaco.editor.ICodeEditor,
  groupId: string,
  startLine: number,
  endLine: number,
): ReviewTarget | undefined {
  const model = editor.getModel();
  const tab = activeTabInGroup(groupId);
  if (!model || !tab) return undefined;
  const lines: string[] = [];
  for (let line = startLine; line <= endLine; line++) lines.push(model.getLineContent(line));
  return {
    path: workspaceRelativePath(tab.path),
    languageId: model.getLanguageId(),
    startLine,
    endLine,
    snippet: lines.join('\n'),
    origin: 'code',
    visual: false,
  };
}

/** The visible part of lines `startLine`–`endLine`, gutter included, in window CSS pixels. */
function linesRect(editor: monaco.editor.ICodeEditor, startLine: number, endLine: number): CapturePageRect | undefined {
  const dom = editor.getDomNode();
  if (!dom) return undefined;
  const box = dom.getBoundingClientRect();
  const scrollTop = editor.getScrollTop();
  const lineHeight = editor.getBottomForLineNumber(endLine) - editor.getTopForLineNumber(endLine);
  const top = Math.max(box.top, box.top + editor.getTopForLineNumber(startLine) - scrollTop);
  const bottom = Math.min(box.bottom, box.top + editor.getTopForLineNumber(endLine) + lineHeight - scrollTop);
  if (bottom - top < 2) return undefined;
  const layout = editor.getLayoutInfo();
  // Up to the end of the longest selected line, not the whole (often very wide) editor.
  const model = editor.getModel();
  let longest = 0;
  for (let line = startLine; line <= endLine && model; line++) {
    longest = Math.max(longest, model.getLineMaxColumn(line));
  }
  const charWidth = editor.getOption(monaco.editor.EditorOption.fontInfo).typicalHalfwidthCharacterWidth;
  const textWidth = charWidth * (longest + 2);
  const right = Math.min(box.right - layout.verticalScrollbarWidth, box.left + layout.contentLeft + textWidth);
  return { x: box.left, y: top, width: Math.max(right - box.left, 160), height: bottom - top };
}

/** The group's editor selection as a target, or undefined when nothing is selected. */
export function editorSelectionTarget(groupId: string): EditorSelectionTarget | undefined {
  const editor = getEditorForGroup(groupId);
  const selection = editor?.getSelection();
  if (!editor || !selection || selection.isEmpty()) return undefined;
  // A selection ending at column 1 does not really include that last line.
  const endLine =
    selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber
      ? selection.endLineNumber - 1
      : selection.endLineNumber;
  const target = targetForLines(editor, groupId, selection.startLineNumber, endLine);
  const rect = linesRect(editor, selection.startLineNumber, endLine);
  if (!target || !rect) return undefined;
  const selectedText = editor.getModel()?.getValueInRange(selection) ?? '';
  return { target, rect, selectedText, signature: `${groupId}:${target.path}:${selection.toString()}` };
}

/** The lines a screen area drawn over the group's editor covers. */
export function editorAreaTarget(groupId: string, area: CapturePageRect): ReviewTarget | undefined {
  const editor = getEditorForGroup(groupId);
  const dom = editor?.getDomNode();
  if (!editor || !dom) return undefined;
  const box = dom.getBoundingClientRect();
  const x = box.left + editor.getLayoutInfo().contentLeft + 4;
  const lineAt = (y: number) => {
    const clamped = Math.min(Math.max(y, box.top + 1), box.bottom - 1);
    return editor.getTargetAtClientPoint(x, clamped)?.position?.lineNumber;
  };
  const startLine = lineAt(area.y + 2);
  const endLine = lineAt(area.y + area.height - 2);
  if (!startLine || !endLine) return undefined;
  return targetForLines(editor, groupId, Math.min(startLine, endLine), Math.max(startLine, endLine));
}

/** Current text of an open file, if it has a Monaco model (it may hold unsaved edits). */
export function modelText(uri: string): string | undefined {
  return getModel(uri)?.getValue();
}

/** The editor group whose source editor contains `element`, if any (diff editors excluded). */
export function sourceEditorGroupAt(element: Element): string | undefined {
  const groupId = element.closest<HTMLElement>('[data-group-id]')?.dataset.groupId;
  if (!groupId) return undefined;
  return getEditorForGroup(groupId)?.getDomNode()?.contains(element) ? groupId : undefined;
}

/**
 * Shows lines `startLine`–`endLine` of `uri` in the active group's editor and
 * returns where they are on screen; undefined when that editor does not show
 * the file's source (a preview, for instance).
 */
export function revealLinesRect(groupId: string, uri: string, startLine: number, endLine: number): CapturePageRect | undefined {
  const editor = getEditorForGroup(groupId);
  if (!editor || editor.getModel()?.uri.toString() !== uri) return undefined;
  editor.revealLinesInCenterIfOutsideViewport(startLine, endLine, monaco.editor.ScrollType.Immediate);
  editor.setPosition({ lineNumber: startLine, column: 1 });
  return linesRect(editor, startLine, endLine);
}
