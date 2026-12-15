import type { RequestEvent } from '@sveltejs/kit';
import { screenshotReadiness, type ScreenshotEnv } from './config';
import { enqueueScreenshot } from './jobs';

export type ScreenshotMutation = { env: ScreenshotEnv; requestHost: string };

export function screenshotMutation({
  locals,
  url,
}: Pick<RequestEvent, 'locals' | 'url'>): ScreenshotMutation | undefined {
  if (
    locals.demoGuest ||
    locals.env.LINKROVIA_DEMO_MODE === 'true' ||
    screenshotReadiness(locals.env).state !== 'ready'
  )
    return;
  return { env: locals.env, requestHost: url.hostname };
}

export async function autoCaptureLink(
  mutation: ScreenshotMutation,
  id: string,
  expectedDestination: string,
  reason: 'create' | 'destination_changed',
) {
  try {
    const result = await enqueueScreenshot(mutation.env, id, reason, {
      requestHost: mutation.requestHost,
      expectedDestination,
    });
    if ('error' in result && result.error !== 'feature_disabled') {
      console.info('Screenshot capture skipped', {
        status: 'skipped',
        errorCode: result.error,
      });
    }
  } catch {
    // Screenshot infrastructure must never change the outcome of a saved link.
    console.warn('Screenshot enqueue failed', {
      status: 'failed',
      errorCode: 'unavailable',
    });
  }
}
