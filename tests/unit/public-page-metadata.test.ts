import { beforeEach, expect, it, vi } from 'vitest';
import { extractOpenGraph } from '../../services/page-metadata/open-graph';
import { checkPublicDns } from '../../src/lib/server/domains/dns';
import { readPublicPageMetadata } from '../../src/lib/server/links/public-page-metadata';

vi.mock('../../services/page-metadata/open-graph', () => ({
  extractOpenGraph: vi.fn(),
}));

const title = { title: 'Example', description: '' };
const page = 'https://example.com/article';

function mockFetch(
  destination: (url: URL) => Response,
  publicDns: (hostname: string) => boolean = () => true,
) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.hostname !== 'cloudflare-dns.com') return destination(url);
    const hostname = url.searchParams.get('name') ?? '';
    return Response.json({
      Status: 0,
      Answer:
        url.searchParams.get('type') === 'A'
          ? [{ type: 1, data: publicDns(hostname) ? '1.1.1.1' : '10.0.0.1' }]
          : [],
    });
  });
}

function html(body = '<head><title>Example</title></head>') {
  return new Response(body, { headers: { 'content-type': 'text/html' } });
}

beforeEach(() => {
  vi.mocked(extractOpenGraph).mockReset().mockResolvedValue(title);
});

it('checks public DNS at each HTTPS redirect and uses the same deadline', async () => {
  const send = mockFetch((url) =>
    url.hostname === 'example.com'
      ? new Response(null, {
          status: 302,
          headers: { location: 'https://example.org/landing' },
        })
      : html(),
  );

  await expect(
    readPublicPageMetadata(`${page}#fragment`, { send }),
  ).resolves.toEqual(title);

  const requests = send.mock.calls.map(([input]) => new URL(String(input)));
  expect(
    requests.map((url) => url.searchParams.get('name') ?? url.href),
  ).toEqual([
    'example.com',
    'example.com',
    page,
    'example.org',
    'example.org',
    'https://example.org/landing',
  ]);
  expect(new Set(send.mock.calls.map(([, init]) => init?.signal)).size).toBe(1);
  for (const index of [2, 5]) {
    const options = send.mock.calls[index][1];
    expect(options).toMatchObject({ redirect: 'manual', credentials: 'omit' });
    const headers = new Headers(options?.headers);
    expect(headers.get('purpose')).toBe('preview');
    expect(headers.has('authorization')).toBe(false);
    expect(headers.has('cookie')).toBe(false);
  }
});

it('skips a redirect destination outside the public network', async () => {
  const send = mockFetch(
    () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://example.org/' },
      }),
    (hostname) => hostname === 'example.com',
  );
  await expect(readPublicPageMetadata(page, { send })).resolves.toBeNull();
  expect(
    send.mock.calls.map(([input]) => new URL(String(input)).hostname),
  ).toEqual([
    'cloudflare-dns.com',
    'cloudflare-dns.com',
    'example.com',
    'cloudflare-dns.com',
    'cloudflare-dns.com',
  ]);
  expect(extractOpenGraph).not.toHaveBeenCalled();
});

it('accepts a public workers.dev page as a destination', async () => {
  const hostname = 'example.pages.workers.dev';
  const send = mockFetch(() => html());
  await expect(
    readPublicPageMetadata(`https://${hostname}/article`, { send }),
  ).resolves.toEqual(title);
  expect(send).toHaveBeenCalledTimes(3);
});

it('retains the existing workers.dev restriction for domain registration', async () => {
  const send = mockFetch(() => html());
  await expect(checkPublicDns('example.pages.workers.dev', send)).resolves.toBe(
    'dns_unsafe',
  );
  expect(send).not.toHaveBeenCalled();
});

it.each(['http://example.org/', '/older\\article'])(
  'skips an unsupported redirect location %s',
  async (location) => {
    const send = mockFetch(
      () => new Response(null, { status: 302, headers: { location } }),
    );
    await expect(readPublicPageMetadata(page, { send })).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(3);
  },
);

it('stops after three redirects', async () => {
  const send = mockFetch(
    () => new Response(null, { status: 307, headers: { location: '/next' } }),
  );
  await expect(readPublicPageMetadata(page, { send })).resolves.toBeNull();
  expect(
    send.mock.calls.filter(
      ([input]) => new URL(String(input)).hostname === 'example.com',
    ),
  ).toHaveLength(4);
});

it.each([
  'http://example.com/',
  'https://example.com:444/',
  'https://service.local/',
])(
  'ignores unsupported destination %s without sending a request',
  async (destination) => {
    const send = mockFetch(() => html());
    await expect(
      readPublicPageMetadata(destination, { send }),
    ).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  },
);

it('supplies a bounded prefix to the parser and cancels the remaining body', async () => {
  const prefix = '<head><title>Example</title></head>';
  const cancel = vi.fn();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(prefix + 'x'.repeat(70_000)));
    },
    cancel,
  });
  const send = mockFetch(
    () =>
      new Response(body, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  );
  vi.mocked(extractOpenGraph).mockImplementation(async (response) => {
    const htmlPrefix = await response.text();
    expect(htmlPrefix.startsWith(prefix)).toBe(true);
    expect(htmlPrefix).toHaveLength(65_536);
    return title;
  });
  await expect(readPublicPageMetadata(page, { send })).resolves.toEqual(title);
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  [429, 'text/html'],
  [200, 'image/png'],
])(
  'returns a miss for status %s and media type %s',
  async (status, mediaType) => {
    const send = mockFetch(
      () =>
        new Response('Unavailable', {
          status,
          headers: { 'content-type': mediaType },
        }),
    );
    await expect(readPublicPageMetadata(page, { send })).resolves.toBeNull();
    expect(extractOpenGraph).not.toHaveBeenCalled();
  },
);

it('cancels a pending response body on abort', async () => {
  const controller = new AbortController();
  const reading = Promise.withResolvers<void>();
  const cancel = vi.fn();
  const body = new ReadableStream(
    { pull: () => reading.resolve(), cancel },
    { highWaterMark: 0 },
  );
  const send = mockFetch(
    () => new Response(body, { headers: { 'content-type': 'text/html' } }),
  );
  const metadata = readPublicPageMetadata(page, {
    send,
    signal: controller.signal,
  });
  await reading.promise;
  controller.abort();

  await expect(metadata).resolves.toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
  expect(extractOpenGraph).not.toHaveBeenCalled();
});
