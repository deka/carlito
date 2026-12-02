/** Audio and video formats Chromium plays natively, shown in a media preview tab. */
export const mediaMimeTypes: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.oga': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
};

function extensionOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function mediaMimeTypeForPath(path: string): string | undefined {
  return mediaMimeTypes[extensionOf(path)];
}

export function isMediaPath(path: string): boolean {
  return mediaMimeTypeForPath(path) !== undefined;
}

export function isAudioPath(path: string): boolean {
  return mediaMimeTypeForPath(path)?.startsWith('audio/') ?? false;
}
