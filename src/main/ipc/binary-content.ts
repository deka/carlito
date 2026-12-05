/**
 * Like git: a NUL byte near the start means the file is not text (archives,
 * Office documents, fonts, executables…). UTF-16 text counts as binary too.
 */
export function isBinaryContent(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8000).includes(0);
}
