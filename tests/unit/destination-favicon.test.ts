import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { handleDestinationFavicon } from '../../src/lib/server/links/destination-favicon';

const adminUrl = new URL('https://go.example.com/admin/link-favicon');
const origin = 'https://icons.example.com';
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
    'base64',
  ),
);

function icon() {
  return new Response(png.slice(), {
    headers: {
      'content-type': 'image/png',
      'set-cookie': 'companion-secret=none',
      'x-private-diagnostic': 'not for the browser',
    },
  });
}

function setup(
  fetchIcon = vi.fn<(_: string, init?: RequestInit) => Promise<Response>>(
    async () => icon(),
  ),
) {
  const entries = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (key: Request) => entries.get(key.url)?.clone()),
    put: vi.fn(async (key: Request, response: Response) => {
      entries.set(key.url, response.clone());
    }),
  };
  vi.stubGlobal('caches', { open: vi.fn(async () => cache) });
  const limit = vi.fn(async (_: { key: string }) => ({ success: true }));
  const locals: App.Locals = {
    locale: 'en',
    session: {
      csrfToken: 'test-token',
      user: {
        id: 'test-user',
        email: 'test@example.com',
        role: 'admin',
        locale: 'en',
        timezone: null,
        theme: 'system',
      },
    },
    env: {
      PAGE_METADATA: { fetch: fetchIcon },
      AUTH_LIMIT: { limit },
    } as unknown as App.Locals['env'],
  };

  function request(
    form = new URLSearchParams({ origin }),
    browserOrigin: string | null = adminUrl.origin,
    url = adminUrl,
  ) {
    const headers = new Headers({
      cookie: 'session=private',
      authorization: 'Bearer private',
      referer: 'https://go.example.com/admin/links/edit-me',
    });
    if (browserOrigin) headers.set('origin', browserOrigin);
    return handleDestinationFavicon({
      locals,
      url,
      request: new Request(url, { method: 'POST', body: form, headers }),
    } as RequestEvent);
  }

  return { cache, limit, locals, request, fetchIcon };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('private destination favicon endpoint', () => {
  it('requires an administrative session before reading the favicon cache', async () => {
    const { cache, locals, request } = setup();
    locals.session = null;
    expect((await request()).status).toBe(401);
    locals.demoGuest = true;
    expect((await request()).status).toBe(401);
    expect(cache.match).not.toHaveBeenCalled();
  });

  it.each(['https://foreign.example.com', null])(
    'rejects an absent or foreign Origin before any companion call (%s)',
    async (browserOrigin) => {
      const { fetchIcon, request } = setup();
      expect((await request(undefined, browserOrigin)).status).toBe(403);
      expect(fetchIcon).not.toHaveBeenCalled();
    },
  );

  it.each([
    'https://icons.example.com/private?token=secret#member',
    'https://icons.example.com/',
    'https://icons.example.com:443',
    'https://icons.example.com:8443',
    'https://user:password@icons.example.com',
    'https://localhost',
    'https://127.0.0.1',
    'http://icons.example.com',
  ])(
    'rejects values that are not canonical eligible origins (%s)',
    async (value) => {
      const { fetchIcon, request } = setup();
      expect(
        (await request(new URLSearchParams({ origin: value }))).status,
      ).toBe(400);
      expect(fetchIcon).not.toHaveBeenCalled();
    },
  );

  it('refuses surplus form fields and query parameters', async () => {
    const { fetchIcon, request } = setup();
    expect(
      (await request(new URLSearchParams({ origin, token: 'private' }))).status,
    ).toBe(400);
    expect(
      (await request(new URLSearchParams(`origin=${origin}&origin=${origin}`)))
        .status,
    ).toBe(400);
    expect(
      (
        await request(
          undefined,
          undefined,
          new URL(`${adminUrl}?origin=${origin}`),
        )
      ).status,
    ).toBe(400);
    expect(fetchIcon).not.toHaveBeenCalled();
  });

  it('keeps favicon lookups disabled even for signed-in demo operators', async () => {
    const { fetchIcon, locals, request } = setup();
    locals.env.LINKROVIA_DEMO_MODE = 'true';
    expect((await request()).status).toBe(204);
    expect(fetchIcon).not.toHaveBeenCalled();
  });

  it('returns a private empty fallback when the companion is unavailable', async () => {
    const { cache, fetchIcon, limit, locals, request } = setup();
    delete locals.env.PAGE_METADATA;
    const response = await request();
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(cache.match).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
    expect(fetchIcon).not.toHaveBeenCalled();
  });

  it('sends only the non-www origin to the companion and returns only a private PNG', async () => {
    const fetchIcon = vi.fn(async (_: string, __?: RequestInit) => icon());
    const { request } = setup(fetchIcon);
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('x-private-diagnostic')).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
    expect(fetchIcon).toHaveBeenCalledOnce();
    expect(fetchIcon).toHaveBeenCalledWith(
      'https://page-metadata.invalid/favicon',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"url":"https://icons.example.com/"}',
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      },
    );
  });

  it('reuses cached PNGs for seven days and charges only uncached origins per user', async () => {
    const { cache, fetchIcon, limit, request } = setup();
    expect((await request()).status).toBe(200);
    expect(cache.put.mock.calls[0]?.[0].url).not.toContain(origin);
    expect(cache.put.mock.calls[0]?.[1].headers.get('cache-control')).toBe(
      'public, max-age=604800',
    );
    expect((await request()).status).toBe(200);
    expect(limit).toHaveBeenCalledOnce();
    expect(limit).toHaveBeenCalledWith({
      key: expect.stringContaining('test-user'),
    });
    expect(fetchIcon).toHaveBeenCalledOnce();
    expect(
      (
        await request(
          new URLSearchParams({ origin: 'https://new.example.com' }),
        )
      ).status,
    ).toBe(200);
    expect(fetchIcon).toHaveBeenCalledTimes(2);
  });

  it('caches a terminal miss for one day', async () => {
    const { cache, fetchIcon, limit, request } = setup(
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    expect((await request()).status).toBe(204);
    expect(cache.put.mock.calls[0]?.[1].headers.get('cache-control')).toBe(
      'public, max-age=86400',
    );
    expect((await request()).status).toBe(204);
    expect(fetchIcon).toHaveBeenCalledOnce();
    expect(limit).toHaveBeenCalledOnce();
  });

  it.each([
    () => new Response(null, { status: 503 }),
    () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://other.example.com' },
      }),
    () =>
      new Response('mislabelled XML', {
        headers: { 'content-type': 'image/png' },
      }),
    () =>
      new Response(png.slice(), {
        headers: { 'content-type': 'image/svg+xml' },
      }),
    () =>
      new Response(new Uint8Array(65_537), {
        headers: { 'content-type': 'image/png' },
      }),
  ])(
    'does not cache invalid or transient companion responses (#%#)',
    async (makeResponse) => {
      const fetchIcon = vi.fn(async () => makeResponse());
      const { cache, request } = setup(fetchIcon);
      expect((await request()).status).toBe(503);
      expect((await request()).status).toBe(503);
      expect(cache.put).not.toHaveBeenCalled();
      expect(fetchIcon).toHaveBeenCalledTimes(2);
    },
  );

  it('does not emit or cache an image without a complete PNG data chunk', async () => {
    const invalid = png.slice();
    new DataView(invalid.buffer).setUint32(33, invalid.length);
    const { cache, request } = setup(
      vi.fn(
        async () =>
          new Response(invalid, { headers: { 'content-type': 'image/png' } }),
      ),
    );
    expect((await request()).status).toBe(503);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('serves valid icons when the cache fails', async () => {
    const { cache, request } = setup();
    cache.match.mockRejectedValueOnce(new Error('cache unavailable'));
    cache.put.mockRejectedValueOnce(new Error('cache unavailable'));
    expect((await request()).status).toBe(200);
  });

  it('does not call the companion if the per-user rate limiter denies the request', async () => {
    const { fetchIcon, request, limit } = setup();
    limit.mockResolvedValueOnce({ success: false });
    expect((await request()).status).toBe(429);
    expect(fetchIcon).not.toHaveBeenCalled();
  });

  it('falls back at the timeout even if the companion has not responded to abort', async () => {
    vi.useFakeTimers();
    const fetchIcon = vi.fn<
      (_: string, init?: RequestInit) => Promise<Response>
    >(() => new Promise(() => {}));
    const { cache, request } = setup(fetchIcon);
    const response = request();
    await vi.waitFor(() => expect(fetchIcon).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await response).status).toBe(503);
    expect(fetchIcon.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(cache.put).not.toHaveBeenCalled();
  });
});
