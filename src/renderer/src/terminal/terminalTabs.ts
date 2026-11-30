import { useEditorStore, type OpenTabRequest } from '../store/useEditorStore';
import { terminalScheme } from './terminalUri';

// Lightweight helpers only: keep xterm out of this module so the shell can import it.

/** True when keyboard focus is inside a terminal view. */
export function isTerminalElement(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.terminal-view') !== null;
}

function newTerminalTab(): OpenTabRequest {
  const store = useEditorStore.getState();
  const count = store.tabs.filter((tab) => tab.uri.startsWith(terminalScheme)).length;
  return {
    uri: `${terminalScheme}${crypto.randomUUID()}`,
    // Not a file: point at the workspace so path-based UI (tooltips) stays meaningful.
    path: store.workspace?.rootPath ?? '',
    languageId: 'plaintext',
    title: count === 0 ? 'Terminal' : `Terminal ${count + 1}`,
  };
}

export function openTerminal(): void {
  useEditorStore.getState().openFile(newTerminalTab());
}

export function openTerminalInNewGroup(direction: 'vertical' | 'horizontal'): void {
  useEditorStore.getState().openInNewGroup(newTerminalTab(), direction);
}
