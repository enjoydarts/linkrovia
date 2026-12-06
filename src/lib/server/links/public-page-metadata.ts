import { extractOpenGraph } from '../../../../services/page-metadata/open-graph';
import { checkPublicHostDns } from '../domains/dns';
import { parseDestinationUrl } from '../security/url-policy';
import type { PageMetadata } from './page-metadata';

const maxHtmlBytes = 65_536;
const maxRedirects = 3;
const deadlineMs = 5_000;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

function publicHttpsUrl(destination: string): URL | null {
  const url = parseDestinationUrl(destination);
  if (!url || url.protocol !== 'https:' || url.port) return null;
  url.hash = '';
  return url;
}

async function readHtmlPrefix(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', cancel, { once: true });
  const bytes = new Uint8Array(maxHtmlBytes);
  let size = 0;
  try {
    while (size < bytes.length) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, bytes.length - size);
      bytes.set(chunk, size);
      size += chunk.byteLength;
    }
    signal.throwIfAborted();
    return bytes.subarray(0, size);
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

/** Requires hosted Cloudflare Workers with global_fetch_strictly_public. */
export async function readPublicPageMetadata(
  destination: string,
  {
    send = fetch,
    signal: callerSignal,
  }: { send?: typeof fetch; signal?: AbortSignal } = {},
): Promise<PageMetadata | null> {
  let target = publicHttpsUrl(destination);
  if (!target) return null;
  // A single deadline covers DNS, redirects, and reading the HTML body.
  const deadline = AbortSignal.timeout(deadlineMs);
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, deadline])
    : deadline;

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      signal.throwIfAborted();
      const dns = await checkPublicHostDns(target.hostname, (input, init) =>
        send(input, { ...init, signal }),
      );
      // The hosted fetch proxy enforces public routes on the actual connection.
      if (dns !== 'public_dns') return null;
      signal.throwIfAborted();
      const response = await send(target, {
        headers: {
          accept: 'text/html',
          purpose: 'preview',
          'user-agent': 'Linkrovia',
        },
        credentials: 'omit',
        redirect: 'manual',
        signal,
      });

      const contentType = response.headers
        .get('content-type')
        ?.split(';', 1)[0]
        .trim()
        .toLowerCase();
      if (
        response.status === 200 &&
        contentType === 'text/html' &&
        response.body
      ) {
        const prefix = await readHtmlPrefix(response.body, signal);
        return await extractOpenGraph(new Response(prefix));
      }

      // A cancellation may still be pending when the deadline expires.
      void response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location')?.trim();
      if (
        !redirectStatuses.has(response.status) ||
        !location ||
        /[\x00-\x20\x7f\\]/.test(location) ||
        hop === maxRedirects
      )
        return null;
      target = publicHttpsUrl(new URL(location, target).href);
      if (!target) return null;
    }
  } catch {
    return null;
  }

  return null;
}
