import type { RequestEvent } from '@sveltejs/kit';
import { checkCsrfToken } from '../auth/session';
import { readSmallForm, requireSameOrigin } from '../security/request';

export function screenshotSession(event: Pick<RequestEvent, 'locals'>) {
  const { demoGuest, env, session } = event.locals;
  if (
    demoGuest ||
    env.LINKROVIA_DEMO_MODE === 'true' ||
    !env.DB ||
    !session ||
    (session.user.role !== 'owner' && session.user.role !== 'admin')
  )
    return null;
  return session;
}

export async function screenshotForm(event: RequestEvent, owner = false) {
  const session = screenshotSession(event);
  if (
    !session ||
    (owner && session.user.role !== 'owner') ||
    !requireSameOrigin(event.request, event.url)
  )
    return null;
  const form = await readSmallForm(event.request);
  return form && checkCsrfToken(form.get('csrfToken'), session.csrfToken)
    ? { session, form }
    : null;
}

export const privateScreenshotHeaders = {
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
};
