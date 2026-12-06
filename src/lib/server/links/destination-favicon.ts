import type { RequestEvent } from '@sveltejs/kit';
import { hex, sha256 } from '../auth/crypto';
import { allowAuthAttempt } from '../security/rate-limit';
import { readSmallForm, requireSameOrigin } from '../security/request';
import { parseDestinationUrl } from '../security/url-policy';

const pngType = 'image/png';
const maxIconBytes = 64 * 1024;
const maxIconSide = 64;
const faviconTimeoutMs = 15_000;
const cacheName = 'linkrovia-destination-favicon-v1';
const missType = 'application/x-linkrovia-favicon-miss';

type FaviconLookup =
  { status: 200; image: Uint8Array<ArrayBuffer> } | { status: 204 | 503 };

export function destinationFaviconAvailable({
  demoGuest,
  env,
  session,
}: App.Locals): boolean {
  return Boolean(
    session &&
    !demoGuest &&
    env.LINKROVIA_DEMO_MODE !== 'true' &&
    env.PAGE_METADATA,
  );
}

function parseFaviconOrigin(value: string | null): string | null {
  const url = parseDestinationUrl(value);
  if (!url || url.protocol !== 'https:' || url.port || value !== url.origin)
    return null;
  return url.origin;
}

function faviconResponse(status: number, image: BodyInit | null = null) {
  const headers = new Headers({
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  });
  if (image !== null) headers.set('content-type', pngType);
  return new Response(image, { status, headers });
}

async function openFaviconCache(host: URL, origin: string) {
  try {
    const cache = await globalThis.caches?.open(cacheName);
    if (!cache) return null;
    const key = hex(await sha256(origin));
    const request = new Request(
      new URL(`/.well-known/linkrovia/favicon-cache/v1/${key}`, host),
    );
    return { cache, request };
  } catch {
    return null;
  }
}

type FaviconCache = NonNullable<Awaited<ReturnType<typeof openFaviconCache>>>;

async function readFaviconCache({ cache, request }: FaviconCache) {
  try {
    const cached = await cache.match(request);
    if (cached?.status !== 200) return null;
    const type = cached.headers.get('content-type');
    if (type === missType) return faviconResponse(204);
    if (type === pngType && cached.body)
      return faviconResponse(200, cached.body);
  } catch {
    // Cache availability varies across deployment and development environments.
  }
  return null;
}

async function writeFaviconCache(
  { cache, request }: FaviconCache,
  result: FaviconLookup,
) {
  if (result.status === 503) return;
  const image = result.status === 200 ? result.image : null;
  try {
    await cache.put(
      request,
      new Response(image, {
        headers: {
          'cache-control': `public, max-age=${image ? 604800 : 86400}`,
          'content-type': image ? pngType : missType,
        },
      }),
    );
  } catch {
    // A failed cache write does not prevent returning the verified result.
  }
}

function isSmallPng(bytes: Uint8Array): boolean {
  if (bytes.length < 57) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (
    view.getBigUint64(0) !== 0x89504e470d0a1a0an ||
    view.getUint32(8) !== 13 ||
    view.getUint32(12) !== 0x49484452 || // IHDR
    width === 0 ||
    width > maxIconSide ||
    height === 0 ||
    height > maxIconSide
  )
    return false;

  let hasImageData = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const type = view.getUint32(offset + 4);
    const end = offset + 12 + size;
    if (end > bytes.length) return false;
    if (type === 0x49444154 && size > 0) hasImageData = true; // IDAT
    if (type === 0x49454e44) {
      // IEND
      return (
        hasImageData &&
        size === 0 &&
        end === bytes.length &&
        view.getUint32(end - 4) === 0xae426082
      );
    }
    offset = end;
  }
  return false;
}

async function readIcon(
  response: Response,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const length = response.headers.get('content-length');
  if (
    response.headers.get('content-type') !== pngType ||
    !response.body ||
    (length !== null &&
      (!/^\d+$/.test(length) || Number(length) > maxIconBytes))
  ) {
    await response.body?.cancel();
    return null;
  }

  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxIconBytes);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxIconBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    const image = bytes.subarray(0, size);
    return isSmallPng(image) ? image : null;
  } finally {
    reader.releaseLock();
  }
}

async function lookupFavicon(
  binding: Pick<Fetcher, 'fetch'>,
  origin: string,
  signal: AbortSignal,
): Promise<FaviconLookup> {
  try {
    const response = await binding.fetch(
      'https://page-metadata.invalid/favicon',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: `${origin}/` }),
        redirect: 'manual',
        signal,
      },
    );
    if (signal.aborted || response.status !== 200) {
      await response.body?.cancel();
      return { status: response.status === 204 ? 204 : 503 };
    }
    const image = await readIcon(response);
    return image ? { status: 200, image } : { status: 503 };
  } catch {
    return { status: 503 };
  }
}

async function readDestinationFavicon(
  binding: Pick<Fetcher, 'fetch'>,
  origin: string,
): Promise<FaviconLookup> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<FaviconLookup>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: 503 });
    }, faviconTimeoutMs);
  });
  try {
    return await Promise.race([
      lookupFavicon(binding, origin, controller.signal),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function handleDestinationFavicon(event: RequestEvent) {
  const { locals, request, url } = event;
  if (!locals.session || locals.demoGuest) return faviconResponse(401);
  if (!requireSameOrigin(request, url)) return faviconResponse(403);
  if (url.search) return faviconResponse(400);

  const binding = locals.env.PAGE_METADATA;
  if (!binding || !destinationFaviconAvailable(locals))
    return faviconResponse(204);

  const form = await readSmallForm(request, 512);
  const origin =
    form?.size === 1 ? parseFaviconOrigin(form.get('origin')) : null;
  if (!origin) return faviconResponse(400);

  const cache = await openFaviconCache(url, origin);
  const cached = cache && (await readFaviconCache(cache));
  if (cached) return cached;

  try {
    const allowed = await allowAuthAttempt(
      event,
      `destination-favicon:${locals.session.user.id}`,
      { byAddress: false },
    );
    if (!allowed) return faviconResponse(429);
  } catch {
    return faviconResponse(503);
  }

  const result = await readDestinationFavicon(binding, origin);
  if (cache) await writeFaviconCache(cache, result);
  return faviconResponse(
    result.status,
    result.status === 200 ? result.image : null,
  );
}
