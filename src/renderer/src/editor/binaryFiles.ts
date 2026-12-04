/**
 * Files found not to be text when read (archives, Office documents, fonts…).
 * Their tab shows an "open with the default app" notice instead of a Monaco
 * model full of undecodable bytes. Kept free of Monaco imports: the app shell
 * uses it to pick what a group displays.
 */
const binaryPaths = new Set<string>();

/** Record what the last read of `path` found; call it before opening the tab. */
export function setBinaryFile(path: string, binary: boolean | undefined): void {
  if (binary) binaryPaths.add(path);
  else binaryPaths.delete(path);
}

export function isBinaryFile(path: string): boolean {
  return binaryPaths.has(path);
}
