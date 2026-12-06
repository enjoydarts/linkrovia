const maxConcurrent = 3;
const maxOrigins = 64;
const maxIconBytes = 64 * 1024;
const faviconEndpoint = '/admin/link-favicon';

type Listener = (image: Blob | null) => void;
type Pending = { listeners: Set<Listener>; started: boolean };
type CacheEntry = { image: Blob | null; expires: number };

// Only accessed by components after their elements attach in the browser.
const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Pending>();
let running = 0;

export function destinationFaviconOrigin(destination: string): string | null {
  const authority = /^https:\/\/([^/?#]+)/i.exec(destination)?.[1];
  if (!authority || !/^[^@\s%:\\\[\]]+(?::443)?$/u.test(authority)) return null;
  try {
    const hostname = new URL(`https://${authority}`).hostname.replace(
      /\.$/,
      '',
    );
    if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(hostname)) return null;
    return `https://${hostname}`;
  } catch {
    return null;
  }
}

async function fetchFavicon(origin: string): Promise<CacheEntry | null> {
  try {
    const response = await fetch(faviconEndpoint, {
      method: 'POST',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      // Preserve Origin for the CSRF check while omitting the current page path.
      referrerPolicy: 'origin',
      body: new URLSearchParams({ origin }),
      signal: AbortSignal.timeout(17_000),
    });
    if (response.status === 204)
      return { image: null, expires: Date.now() + 60_000 };
    if (
      response.status !== 200 ||
      response.headers.get('content-type') !== 'image/png'
    ) {
      await response.body?.cancel();
      return null;
    }
    const image = await response.blob();
    return image.size > 0 && image.size <= maxIconBytes
      ? { image, expires: Date.now() + 300_000 }
      : null;
  } catch {
    return null;
  }
}

function cacheFavicon(origin: string, entry: CacheEntry) {
  cache.delete(origin);
  cache.set(origin, entry);
  if (cache.size > maxOrigins) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

function startQueuedRequests() {
  for (const [origin, job] of pending) {
    if (running >= maxConcurrent) break;
    if (job.started) continue;
    job.started = true;
    running += 1;
    void fetchFavicon(origin).then((result) => {
      if (result) cacheFavicon(origin, result);
      pending.delete(origin);
      running -= 1;
      startQueuedRequests();
      for (const listen of job.listeners) listen(result?.image ?? null);
    });
  }
}

export function watchDestinationFavicon(origin: string, listen: Listener) {
  const saved = cache.get(origin);
  if (saved && saved.expires > Date.now()) {
    cacheFavicon(origin, saved);
    listen(saved.image);
    return;
  }
  cache.delete(origin);

  let job = pending.get(origin);
  if (!job) {
    if (pending.size >= maxOrigins) return;
    job = { listeners: new Set(), started: false };
    pending.set(origin, job);
  }
  const request = job;
  request.listeners.add(listen);
  startQueuedRequests();

  return () => {
    request.listeners.delete(listen);
    if (!request.started && request.listeners.size === 0)
      pending.delete(origin);
  };
}
