import { json } from '@sveltejs/kit';
import {
  privateScreenshotHeaders as headers,
  screenshotForm,
  screenshotSession,
} from '$lib/server/screenshots/admin';
import { enqueueScreenshot } from '$lib/server/screenshots/jobs';
import { getScreenshotTargetLink } from '$lib/server/screenshots/target';
import {
  deleteScreenshot,
  readScreenshotView,
} from '$lib/server/screenshots/view';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  if (!screenshotSession(event))
    return new Response(null, { status: 404, headers });
  try {
    const view = await readScreenshotView(
      event.locals.env,
      event.params.id,
      event.url.hostname,
    );
    return view
      ? json(view, { headers })
      : new Response(null, { status: 404, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
};

export const POST: RequestHandler = async (event) => {
  const auth = await screenshotForm(event);
  if (!auth) return new Response(null, { status: 403, headers });
  const { locals, params, url } = event;
  try {
    const limiter = await locals.env.AUTH_LIMIT?.limit({
      key: `screenshots:${auth.session.user.id}`,
    });
    if (limiter && !limiter.success)
      return json(
        { error: 'rate_limited' },
        { status: 429, headers: { ...headers, 'retry-after': '60' } },
      );
    const result = await enqueueScreenshot(locals.env, params.id, 'manual', {
      requestHost: url.hostname,
    });
    if ('jobId' in result)
      return json({ ...result, status: 'queued' }, { status: 202, headers });
    const status =
      result.error === 'not_found'
        ? 404
        : [
              'quota_exceeded',
              'daily_limit',
              'monthly_limit',
              'cooldown',
            ].includes(result.error)
          ? 429
          : result.error === 'feature_disabled'
            ? 409
            : result.error === 'not_configured' ||
                result.error === 'security_verification_required' ||
                result.error === 'unsafe_provider' ||
                result.error === 'missing_binding'
              ? 503
              : 422;
    const retry = result.retryAt
      ? {
          'retry-after': String(
            Math.max(1, result.retryAt - Math.floor(Date.now() / 1000)),
          ),
        }
      : {};
    return json(result, {
      status,
      headers: { ...headers, ...retry } as HeadersInit,
    });
  } catch {
    return json({ error: 'unavailable' }, { status: 503, headers });
  }
};

export const DELETE: RequestHandler = async (event) => {
  if (!(await screenshotForm(event)))
    return new Response(null, { status: 403, headers });
  try {
    const link = await getScreenshotTargetLink(
      event.locals.env.DB,
      event.params.id,
    );
    if (!link || link.deleted_at !== null)
      return new Response(null, { status: 404, headers });
    await deleteScreenshot(event.locals.env.DB, event.params.id);
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
};
