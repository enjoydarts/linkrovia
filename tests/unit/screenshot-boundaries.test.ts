import type { RequestEvent } from '@sveltejs/kit';
import { expect, it } from 'vitest';
import {
  screenshotForm,
  screenshotSession,
} from '../../src/lib/server/screenshots/admin';
import {
  maxScreenshotBytes,
  readScreenshotImage,
} from '../../src/lib/server/screenshots/image';

const token = 'ab'.repeat(32);
function requestEvent({
  signedIn = true,
  demo = false,
  origin = 'https://go.example.com',
  csrfToken = token,
} = {}) {
  const url = new URL('https://go.example.com/admin/links/123/screenshot');
  const request = new Request(url, {
    method: 'DELETE',
    headers: { origin },
    body: new URLSearchParams({ csrfToken }),
  });
  return {
    url,
    request,
    locals: {
      demoGuest: demo,
      env: { DB: {} },
      session: signedIn ? { user: { role: 'admin' }, csrfToken: token } : null,
    },
  } as unknown as RequestEvent;
}

it('requires an authenticated admin, the same origin, and a matching CSRF token', async () => {
  expect(screenshotSession(requestEvent({ signedIn: false }))).toBeNull();
  expect(screenshotSession(requestEvent({ demo: true }))).toBeNull();
  expect(
    await screenshotForm(requestEvent({ origin: 'https://other.example.com' })),
  ).toBeNull();
  expect(
    await screenshotForm(requestEvent({ csrfToken: 'cd'.repeat(32) })),
  ).toBeNull();
  expect(await screenshotForm(requestEvent(), true)).toBeNull();
  expect(await screenshotForm(requestEvent())).toMatchObject({
    session: { user: { role: 'admin' } },
  });
});

it('rejects non-JPEG payloads and preserves safe rate-limit metadata', async () => {
  await expect(
    readScreenshotImage(
      new Response('<svg/>', {
        headers: { 'content-type': 'image/svg+xml' },
      }),
    ),
  ).rejects.toMatchObject({ code: 'unsupported_content' });
  await expect(
    readScreenshotImage(
      new Response('not a JPEG', {
        headers: { 'content-type': 'image/jpeg' },
      }),
    ),
  ).rejects.toMatchObject({ code: 'unsupported_content' });
  await expect(
    readScreenshotImage(
      new Response('temporary rate limit', {
        status: 429,
        headers: { 'retry-after': '123' },
      }),
    ),
  ).rejects.toMatchObject({ code: 'rate_limited', retryAfter: 123 });
});

it('caps the streamed body even without a Content-Length header', async () => {
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(maxScreenshotBytes));
        controller.enqueue(new Uint8Array([0xff]));
        controller.close();
      },
    }),
    { headers: { 'content-type': 'image/jpeg' } },
  );
  await expect(readScreenshotImage(response)).rejects.toMatchObject({
    code: 'output_too_large',
  });
});

it('cancels the image body when the capture deadline expires during streaming', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const response = new Response(
    new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
    {
      headers: { 'content-type': 'image/jpeg' },
    },
  );
  const image = readScreenshotImage(response, controller.signal);
  controller.abort();
  await expect(image).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled).toBe(true);
});
