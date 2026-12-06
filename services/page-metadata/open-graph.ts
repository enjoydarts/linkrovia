const maxTitleLength = 200;
const maxDescriptionLength = 700;
const maxHtmlBytes = 65_536;

function clean(value: string, limit: number) {
  return value
    .replace(/[\x00-\x1f\x7f\s]+/g, ' ')
    .trim()
    .slice(0, limit);
}

export async function extractOpenGraph(response: Response) {
  if (response.status !== 200 || !response.body) return null;
  const bytes = await readBounded(response.body);
  if (!bytes) return null;

  let ogTitle = '';
  let ogDescription = '';
  let standardDescription = '';
  let documentTitle = '';
  const rewriter = new HTMLRewriter()
    .on('meta', {
      element(element) {
        const property = element.getAttribute('property')?.trim().toLowerCase();
        const name = element.getAttribute('name')?.trim().toLowerCase();
        const content = element.getAttribute('content') ?? '';
        if (property === 'og:title' && !ogTitle)
          ogTitle = clean(content, maxTitleLength);
        if (property === 'og:description' && !ogDescription)
          ogDescription = clean(content, maxDescriptionLength);
        if (name === 'description' && !standardDescription)
          standardDescription = clean(content, maxDescriptionLength);
      },
    })
    .on('title', {
      text(chunk) {
        documentTitle = (documentTitle + chunk.text).slice(0, maxTitleLength);
      },
    });
  await rewriter.transform(htmlResponse(bytes)).text();
  const title = ogTitle || clean(documentTitle, maxTitleLength);
  const description = ogDescription || standardDescription;
  return title || description ? { title, description } : null;
}

function htmlResponse(bytes: Uint8Array<ArrayBuffer>) {
  return new Response(bytes, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

async function readBounded(body: ReadableStream<Uint8Array>) {
  // Apply the same cap at the service boundary before invoking the HTML parser.
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxHtmlBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

type ContainerFetch = (
  path: '/favicon-head' | '/favicon-raster',
  body: ReadableStream | string | null,
) => Promise<Response>;

export async function fetchDestinationFavicon(
  request: Request,
  send: ContainerFetch,
) {
  const head = await send('/favicon-head', request.body);
  if (head.status !== 200 && head.status !== 204) {
    await head.body?.cancel();
    return new Response(null, { status: head.status >= 500 ? 503 : 204 });
  }
  const finalUrl = head.headers.get('x-linkrovia-final-url');
  if (!finalUrl || (head.status === 200 && !head.body)) {
    await head.body?.cancel();
    return new Response(null, { status: head.status === 204 ? 204 : 503 });
  }

  let icon: string | undefined;
  if (head.body) {
    const bytes = await readBounded(head.body);
    if (!bytes) return new Response(null, { status: 503 });
    const rewriter = new HTMLRewriter().on('head link[rel][href]', {
      element(element) {
        if (icon) return;
        const rel = element.getAttribute('rel')?.toLowerCase().split(/\s+/);
        const href = element.getAttribute('href')?.trim();
        const type = element.getAttribute('type')?.trim().toLowerCase();
        if (!rel?.includes('icon') || !href || type === 'image/svg+xml') return;
        try {
          const target = new URL(href, finalUrl);
          if (
            target.protocol !== 'https:' ||
            target.username ||
            target.password ||
            target.port
          )
            return;
          target.hash = '';
          if (target.href.length <= 8192) icon = target.href;
        } catch {
          // Continue looking for an icon link after a malformed URL.
        }
      },
    });
    await rewriter.transform(htmlResponse(bytes)).text();
  }

  const fallback = new URL('/favicon.ico', finalUrl).href;
  const candidates = icon && icon !== fallback ? [icon, fallback] : [fallback];
  let unavailable = false;
  for (const url of candidates) {
    const image = await send('/favicon-raster', JSON.stringify({ url }));
    if (
      image.status === 200 &&
      image.headers.get('Content-Type') === 'image/png' &&
      image.body
    ) {
      const body = await readBounded(image.body);
      if (body?.length)
        return new Response(body, {
          headers: {
            'content-type': 'image/png',
            'x-content-type-options': 'nosniff',
          },
        });
    } else {
      await image.body?.cancel();
    }
    unavailable ||= image.status !== 204;
  }
  return new Response(null, { status: unavailable ? 503 : 204 });
}
