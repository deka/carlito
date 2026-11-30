// Dependency-free on purpose: the editor store and the terminal modules both import it.
export const terminalScheme = 'terminal:';

export function isTerminalUri(uri: string): boolean {
  return uri.startsWith(terminalScheme);
}

export function terminalIdFromUri(uri: string): string {
  return uri.slice(terminalScheme.length);
}
