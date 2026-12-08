import { languageIdFromPath } from '@shared/language-registry';
import { titleFromPath } from '../commands/builtin/pathUtils';
import { useEditorStore } from '../store/useEditorStore';

const diffPrefix = 'git-diff:';
// An encoded absolute path starts with `%2F` or a drive letter, never with this.
const stagedMarker = 'staged:';

/**
 * Changes of a file as VS Code shows them: from the Changes section, the index
 * against the work tree; from Staged Changes (`staged`), HEAD against the index.
 */
export function gitDiffUri(path: string, staged = false): string {
  return `${diffPrefix}${staged ? stagedMarker : ''}${encodeURIComponent(path)}`;
}

export function isGitDiffUri(uri: string): boolean {
  return uri.startsWith(diffPrefix);
}

/** The file a diff tab shows, and whether it shows its staged changes (HEAD → index). */
export function parseGitDiffUri(uri: string): { path: string; staged: boolean } {
  const rest = uri.slice(diffPrefix.length);
  const staged = rest.startsWith(stagedMarker);
  return { path: decodeURIComponent(staged ? rest.slice(stagedMarker.length) : rest), staged };
}

export function pathFromGitDiffUri(uri: string): string {
  return parseGitDiffUri(uri).path;
}

/** Names of a diff's two sides, as in VS Code's tab titles. */
export function gitDiffLabels(staged: boolean): { original: string; modified: string } {
  return staged ? { original: 'HEAD', modified: 'Index' } : { original: 'Index', modified: 'Working Tree' };
}

export function openGitChanges(path: string, staged = false): void {
  useEditorStore.getState().openFile({
    uri: gitDiffUri(path, staged),
    path,
    languageId: languageIdFromPath(path),
    title: `${titleFromPath(path)} (${gitDiffLabels(staged).modified})`,
  });
}
