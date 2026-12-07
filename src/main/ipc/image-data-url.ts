import { imageMimeTypeForPath } from '@shared/image-types';
import type { WorkspaceFs } from '../remote/workspace-fs';

const maxImageFileSize = 10 * 1024 * 1024;
const tooLargeMessage = 'Image exceeds the 10 MiB size limit';

function mimeTypeFor(path: string): string {
  const mimeType = imageMimeTypeForPath(path);
  if (!mimeType) throw new Error('Unsupported image type');
  return mimeType;
}

/** The image file at `path` on `fs` as a data URL, for previews. */
export async function readImageDataUrl(fs: WorkspaceFs, path: string): Promise<string> {
  const mimeType = mimeTypeFor(path);
  let content: Buffer;
  try {
    content = await fs.readFile(path, maxImageFileSize);
  } catch (error) {
    if (error instanceof Error && error.message === 'The file is too large.') throw new Error(tooLargeMessage);
    throw error;
  }
  if (content.byteLength > maxImageFileSize) throw new Error(tooLargeMessage);
  return `data:${mimeType};base64,${content.toString('base64')}`;
}

/** Image bytes read elsewhere (e.g. from git) as a data URL typed from `path`. */
export function imageBytesDataUrl(path: string, bytes: Buffer): string {
  const mimeType = mimeTypeFor(path);
  if (bytes.byteLength > maxImageFileSize) throw new Error(tooLargeMessage);
  return `data:${mimeType};base64,${bytes.toString('base64')}`;
}
