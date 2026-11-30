/**
 * Bridge between the global F2 keybinding and the Explorer: F2 renames the
 * focused tree row instead of the symbol under the editor cursor.
 */
let renameHandler: ((path: string) => void) | undefined;

export function setTreeRenameHandler(handler: ((path: string) => void) | undefined): void {
  renameHandler = handler;
}

/** Returns true when focus is in the Explorer tree, i.e. the key press is handled here. */
export function renameFocusedTreeNode(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.closest('.file-tree-body')) return false;
  const path = active.closest<HTMLElement>('[data-tree-path]')?.dataset.treePath;
  if (path) renameHandler?.(path);
  return true;
}
