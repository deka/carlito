import { net, protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mediaMimeTypeForPath } from '@shared/media-types';

const scheme = 'carlo-file';

export function registerLocalResourceScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        // Lets <video>/<audio> stream and seek instead of buffering whole files.
        stream: true,
      },
    },
  ]);
}

/** Start/end (inclusive) of a single `bytes=` range, or null when unsatisfiable. */
function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    // Suffix range: the last N bytes.
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  return start <= end && start < size ? { start, end } : null;
}

/**
 * Bytes `start`..`end` of a file. Media elements abort range requests all the
 * time (seeking, closing the tab); cancelling destroys the file stream and late
 * chunks are dropped instead of throwing in the main process.
 */
function fileRangeStream(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  const file = createReadStream(path, { start, end });
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      file.on('data', (chunk) => {
        if (closed) return;
        controller.enqueue(new Uint8Array(chunk as Buffer));
        if ((controller.desiredSize ?? 1) <= 0) file.pause();
      });
      file.on('end', () => {
        if (closed) return;
        closed = true;
        controller.close();
      });
      file.on('error', (error) => {
        if (closed) return;
        closed = true;
        controller.error(error);
      });
    },
    pull() {
      file.resume();
    },
    cancel() {
      closed = true;
      file.destroy();
    },
  });
}

async function rangeResponse(path: string, rangeHeader: string): Promise<Response> {
  const { size } = await stat(path);
  const range = parseRange(rangeHeader, size);
  if (!range) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(fileRangeStream(path, range.start, range.end), {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'Content-Type': mediaMimeTypeForPath(path) ?? 'application/octet-stream',
    },
  });
}

export function registerLocalResourceProtocol(): void {
  protocol.handle(scheme, async (request) => {
    const url = new URL(request.url);
    const path = normalize(decodeURIComponent(url.pathname));
    const range = request.headers.get('range');
    if (range) {
      try {
        return await rangeResponse(path, range);
      } catch {
        return new Response(null, { status: 404 });
      }
    }
    return net.fetch(pathToFileURL(path).toString());
  });
}
