export const screenshotWidth = 1280;
export const screenshotHeight = 720;
export const maxScreenshotBytes = 2 * 1024 * 1024;

export class ScreenshotCaptureError extends Error {
  constructor(
    readonly code: string,
    readonly retryAfter?: number,
  ) {
    super(code);
  }
}

function retryAfterSeconds(value: string | null) {
  if (!value) return undefined;
  const delay = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

function jpegDimensions(bytes: Uint8Array) {
  if (
    bytes.length < 12 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes.at(-2) !== 0xff ||
    bytes.at(-1) !== 0xd9
  )
    return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 2; offset < bytes.length - 8;) {
    if (bytes[offset++] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || offset + 2 > bytes.length) return null;
    const length = view.getUint16(offset);
    if (length < 2 || length + offset > bytes.length) return null;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) return null;
      return {
        width: view.getUint16(offset + 5),
        height: view.getUint16(offset + 3),
      };
    }
    offset += length;
  }
  return null;
}

export async function readScreenshotImage(
  response: Response,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const reject = (code: string, retryAfter?: number): never => {
    void response.body?.cancel().catch(() => undefined);
    throw new ScreenshotCaptureError(code, retryAfter);
  };
  if (response.status === 429)
    return reject(
      'rate_limited',
      retryAfterSeconds(response.headers.get('Retry-After')),
    );
  if (response.status === 408 || response.status === 504)
    return reject('timeout');
  if (response.status >= 500) return reject('provider_unavailable');
  if (response.status === 401 || response.status === 403)
    return reject('access_denied');
  const mediaType = response.headers
    .get('Content-Type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  if (response.status !== 200 || mediaType !== 'image/jpeg' || !response.body)
    return reject('unsupported_content');
  if (Number(response.headers.get('Content-Length')) > maxScreenshotBytes)
    return reject('output_too_large');
  const reader = response.body.getReader();
  const cancelRead = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', cancelRead, { once: true });
  if (signal?.aborted) cancelRead();
  const buffer = new Uint8Array(maxScreenshotBytes);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (size + value.byteLength > maxScreenshotBytes) {
        void reader.cancel().catch(() => undefined);
        throw new ScreenshotCaptureError('output_too_large');
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
  } finally {
    signal?.removeEventListener('abort', cancelRead);
    reader.releaseLock();
  }
  const bytes = buffer.subarray(0, size);
  const dimensions = jpegDimensions(bytes);
  if (
    dimensions?.width !== screenshotWidth ||
    dimensions.height !== screenshotHeight
  ) {
    throw new ScreenshotCaptureError('unsupported_content');
  }
  return bytes;
}
