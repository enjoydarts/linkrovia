import {
  privateScreenshotHeaders,
  screenshotSession,
} from '$lib/server/screenshots/admin';
import { readScreenshotObject } from '$lib/server/screenshots/view';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const { locals, params, url } = event;
  const headers = privateScreenshotHeaders;
  if (!screenshotSession(event))
    return new Response(null, { status: 404, headers });
  try {
    const object = await readScreenshotObject(
      locals.env,
      params.id,
      url.hostname,
      url.searchParams.get('v') ?? '',
    );
    if (object)
      return new Response(object.body, {
        headers: {
          ...headers,
          'content-type': 'image/jpeg',
          'content-length': String(object.size),
        },
      });
  } catch {
    // A missing or unavailable private object has the same fallback behavior.
  }
  return new Response(null, { status: 404, headers });
};
