import { afterEach, describe, expect, it, vi } from 'vitest';

const origin = 'https://icons.example.com';

async function setup() {
  vi.resetModules();
  const client = await import('../../src/lib/links/destination-favicon-client');
  const fetchIcon = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchIcon);
  return { ...client, fetchIcon };
}

afterEach(() => vi.unstubAllGlobals());

describe('destination favicon browser client', () => {
  it('extracts only the origin and ignores URLs bearing credentials', async () => {
    const { destinationFaviconOrigin } = await setup();
    expect(
      destinationFaviconOrigin(
        'https://Icons.Example.Com./account?token=private#member',
      ),
    ).toBe(origin);
    expect(
      destinationFaviconOrigin(
        'https://user:password@icons.example.com/account',
      ),
    ).toBeNull();
    expect(destinationFaviconOrigin('https://@icons.example.com/')).toBeNull();
    expect(destinationFaviconOrigin('https://127.0.0.1/private')).toBeNull();
    expect(
      destinationFaviconOrigin('https://icons.example.com:8443/'),
    ).toBeNull();
  });

  it('deduplicates simultaneous same-origin requests and reuses the result', async () => {
    const { fetchIcon, watchDestinationFavicon } = await setup();
    const first = vi.fn();
    const second = vi.fn();
    fetchIcon.mockResolvedValueOnce(
      new Response('png', { headers: { 'content-type': 'image/png' } }),
    );
    watchDestinationFavicon(origin, first);
    watchDestinationFavicon(origin, second);
    await vi.waitFor(() =>
      expect(first).toHaveBeenCalledWith(expect.any(Blob)),
    );
    expect(second).toHaveBeenCalledWith(first.mock.calls[0]?.[0]);
    const next = vi.fn();
    watchDestinationFavicon(origin, next);
    expect(next).toHaveBeenCalledWith(first.mock.calls[0]?.[0]);
    expect(fetchIcon).toHaveBeenCalledOnce();
    expect(fetchIcon).toHaveBeenCalledWith('/admin/link-favicon', {
      method: 'POST',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'origin',
      body: new URLSearchParams({ origin }),
      signal: expect.any(AbortSignal),
    });
  });

  it('limits concurrency and drops queued work when no visible icon is waiting', async () => {
    const { fetchIcon, watchDestinationFavicon } = await setup();
    const requests = Array.from({ length: 4 }, () =>
      Promise.withResolvers<Response>(),
    );
    for (const request of requests)
      fetchIcon.mockReturnValueOnce(request.promise);
    for (let i = 0; i < 3; i++) {
      watchDestinationFavicon(`https://icons${i}.example.com`, vi.fn());
    }
    const removed = vi.fn();
    const stop = watchDestinationFavicon(
      'https://departed.example.com',
      removed,
    );
    const visible = vi.fn();
    watchDestinationFavicon(origin, visible);
    expect(fetchIcon).toHaveBeenCalledTimes(3);
    stop?.();
    requests[0]?.resolve(new Response(null, { status: 204 }));
    await vi.waitFor(() => expect(fetchIcon).toHaveBeenCalledTimes(4));
    expect(fetchIcon.mock.calls[3]?.[1]?.body?.toString()).toBe(
      'origin=https%3A%2F%2Ficons.example.com',
    );
    for (const request of requests.slice(1))
      request.resolve(new Response(null, { status: 204 }));
    await vi.waitFor(() => expect(visible).toHaveBeenCalledWith(null));
    expect(removed).not.toHaveBeenCalled();
  });

  it('does not deliver a response after the visible icon has changed', async () => {
    const { fetchIcon, watchDestinationFavicon } = await setup();
    const previous = Promise.withResolvers<Response>();
    fetchIcon.mockReturnValueOnce(previous.promise);
    fetchIcon.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const oldCallback = vi.fn();
    const nextCallback = vi.fn();
    const stop = watchDestinationFavicon(
      'https://old.example.com',
      oldCallback,
    );
    stop?.();
    watchDestinationFavicon(origin, nextCallback);
    previous.resolve(new Response(null, { status: 204 }));
    await vi.waitFor(() => expect(nextCallback).toHaveBeenCalledWith(null));
    expect(oldCallback).not.toHaveBeenCalled();
  });
});
