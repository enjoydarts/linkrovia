import { dev } from '$app/env';
import { requireDemoView } from '$lib/server/demo/view';
import { getDb } from '$lib/server/db/client';
import {
  getEffectiveTimeZone,
  isDestinationFaviconEnabled,
} from '$lib/server/db/preferences';
import type { LayoutServerLoad } from './$types';

export const load = (async (event) => {
  const { session, db } = requireDemoView(event);
  const { locals } = event;
  const user = session?.user;
  const [timeZone, destinationIconsEnabled] = await Promise.all([
    getEffectiveTimeZone(getDb(db), user?.timezone ?? null),
    isDestinationFaviconEnabled(db),
  ]);
  return {
    locale: locals.locale,
    demoGuest: locals.demoGuest === true,
    user: user
      ? { email: user.email, role: user.role }
      : { email: '', role: 'guest' as const },
    csrfToken: session?.csrfToken ?? '',
    destinationIconsEnabled,
    timeZone,
    analyticsDeferred: !dev && !locals.env.CLICKS && !locals.env.ANALYTICS_SQL,
  };
}) satisfies LayoutServerLoad;
