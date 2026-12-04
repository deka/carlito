import { isBinaryPreviewPath } from '@shared/image-types';
import { languageIdFromPath } from '@shared/language-registry';
import { titleFromPath } from '../commands/builtin/pathUtils';
import { useInlinePreviewStore } from '../preview/inlinePreviewStore';
import { useEditorStore } from '../store/useEditorStore';
import { fileUriFromPath } from '../utils/uriUtils';
import { loadAfterVscodeServices } from '../vscode/servicesReady';
import { setBinaryFile } from './binaryFiles';

interface OpenFileOptions {
  /** Show the tab's inline preview (Markdown, SVG, HTML) instead of its source. */
  preview?: boolean;
}

export async function openFileByPath(
  path: string,
  uri = fileUriFromPath(path),
  options: OpenFileOptions = {},
): Promise<void> {
  if (isBinaryPreviewPath(path)) {
    useEditorStore
      .getState()
      .openFile({ uri, path, languageId: 'plaintext', title: titleFromPath(path) });
    return;
  }
  const languageId = languageIdFromPath(path);
  const { getModel, getOrCreateModel } = await loadAfterVscodeServices(() => import('./models'));
  if (!getModel(uri)) {
    const file = await window.api.file.read(path);
    setBinaryFile(path, file.binary);
    if (file.binary) {
      useEditorStore.getState().openFile({ uri, path, languageId: 'plaintext', title: titleFromPath(path) });
      return;
    }
    getOrCreateModel(uri, file.content, languageId);
  }
  useEditorStore.getState().openFile({ uri, path, languageId, title: titleFromPath(path) });
  if (options.preview) showInlinePreview(uri);
  const workspace = useEditorStore.getState().workspace;
  if (workspace) {
    const { ensureLanguageClient } = await import('../lsp/LanguageClientService');
    await ensureLanguageClient(languageId, workspace.rootUri, uri).catch(console.error);
  }
}

/** Switch the active group's tab for `uri` to its inline preview, if it has one. */
function showInlinePreview(uri: string): void {
  const { tabs, activeGroupId } = useEditorStore.getState();
  const tab = tabs.find((candidate) => candidate.uri === uri);
  if (tab) useInlinePreviewStore.getState().setMode(activeGroupId, tab, 'preview');
}
