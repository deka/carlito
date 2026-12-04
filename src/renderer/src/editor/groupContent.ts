import { isBinaryImagePath, isPdfPath } from '@shared/image-types';
import { isMediaPath } from '@shared/media-types';
import { isGitDiffUri } from '../git/diffTabs';
import { isBinaryFile } from './binaryFiles';
import { isMarkdownPreviewUri } from '../markdown/previewTabs';
import { inlinePreviewKind } from '../preview/inlinePreviews';
import { isInlinePreviewActive } from '../preview/inlinePreviewStore';
import { activeTabInGroup, useEditorStore, type EditorTab } from '../store/useEditorStore';
import { isTerminalUri } from '../terminal/terminalUri';

/**
 * What an editor group displays. The single answer to "where do keyboard
 * commands go?": Monaco commands only target a group whose source editor is
 * visible. Kept free of Monaco imports: the app shell uses it.
 */
export type GroupContentKind =
  | 'empty'
  | 'source'
  | 'inline-preview'
  | 'markdown-preview'
  | 'terminal'
  | 'diff'
  | 'image'
  | 'pdf'
  | 'media'
  | 'binary';

export function groupContentKind(tab: EditorTab | undefined, inlinePreviewed: boolean): GroupContentKind {
  if (!tab) return 'empty';
  if (isGitDiffUri(tab.uri)) return 'diff';
  if (isTerminalUri(tab.uri)) return 'terminal';
  if (isMarkdownPreviewUri(tab.uri)) return 'markdown-preview';
  if (tab.uri.startsWith('file:') && isBinaryImagePath(tab.path)) return 'image';
  if (tab.uri.startsWith('file:') && isPdfPath(tab.path)) return 'pdf';
  if (tab.uri.startsWith('file:') && isMediaPath(tab.path)) return 'media';
  if (tab.uri.startsWith('file:') && isBinaryFile(tab.path)) return 'binary';
  return inlinePreviewed ? 'inline-preview' : 'source';
}

export interface ActiveGroupContent {
  groupId: string;
  tab: EditorTab | undefined;
  kind: GroupContentKind;
}

export function activeGroupContent(): ActiveGroupContent {
  const groupId = useEditorStore.getState().activeGroupId;
  const tab = activeTabInGroup(groupId);
  return { groupId, tab, kind: groupContentKind(tab, isInlinePreviewActive(groupId, tab)) };
}

/** Whether the group shows rendered Markdown that the preview find bar can search. */
export function isSearchablePreview(kind: GroupContentKind, tab: EditorTab | undefined): boolean {
  return kind === 'markdown-preview' || (kind === 'inline-preview' && inlinePreviewKind(tab) === 'markdown');
}
