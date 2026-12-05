import { open } from 'node:fs/promises';
import { imageMimeTypeForPath } from '@shared/image-types';

const maxImageFileSize = 10 * 1024 * 1024;
const tooLargeMessage = 'Image exceeds the 10 MiB size limit';

function mimeTypeFor(path: string): string {
  const mimeType = imageMimeTypeForPath(path);
  if (!mimeType) throw new Error('Unsupported image type');
  return mimeType;
}

/** The image file at `path` as a data URL, for previews. */
export async function readImageDataUrl(path: string): Promise<string> {
  const mimeType = mimeTypeFor(path);
  const file = await open(path, 'r');
  try {
    const fileStats = await file.stat();
    if (!fileStats.isFile()) throw new Error('Image path is not a file');
    if (fileStats.size > maxImageFileSize) throw new Error(tooLargeMessage);
    const content = await file.readFile();
    if (content.byteLength > maxImageFileSize) throw new Error(tooLargeMessage);
    return `data:${mimeType};base64,${content.toString('base64')}`;
  } finally {
    await file.close();
  }
}

/** Image bytes read elsewhere (e.g. from git) as a data URL typed from `path`. */
export function imageBytesDataUrl(path: string, bytes: Buffer): string {
  const mimeType = mimeTypeFor(path);
  if (bytes.byteLength > maxImageFileSize) throw new Error(tooLargeMessage);
  return `data:${mimeType};base64,${bytes.toString('base64')}`;
}
