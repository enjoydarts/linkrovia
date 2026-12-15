import { screenshotOverview } from '$lib/server/screenshots/diagnostics';
import { screenshotReadiness } from '$lib/server/screenshots/config';
import { dev } from '$app/env';
import { error, redirect } from '@sveltejs/kit';
import { loadOperationsHealth } from '$lib/server/operations/health';
import type { PageServerLoad } from './$types';

export const load = (async ({ locals, setHeaders }) => {
  if (locals.demoGuest) {
    setHeaders({ 'cache-control': 'private, no-store' });
    return {
      locale: locals.locale,
      screenshotHealth: null,
      health: {
        database: { status: 'available' as const, sizeBytes: null },
        analytics: 'available' as const,
        clicks: {
          status: 'current' as const,
          latestDay: null,
          completedAt: null,
          missingDays: [],
        },
        conversions: { status: 'current' as const, oldestDueAt: null },
        version: null,
      },
    };
  }
  if (!locals.session) redirect(303, '/login');
  if (locals.session.user.role !== 'owner') error(403, 'Forbidden');

  setHeaders({ 'cache-control': 'private, no-store' });
  const readiness = screenshotReadiness(locals.env);
  const screenshotHealth =
    readiness.browser || readiness.storage || readiness.queue
      ? await screenshotOverview(locals.env)
          .then(({ pending, oldestPendingAt, failedJobs, lastCleanupAt }) => ({
            readiness,
            pending,
            oldestPendingAt,
            failedJobs,
            lastCleanupAt,
          }))
          .catch(() => null)
      : null;
  return {
    locale: locals.locale,
    screenshotHealth,
    health: await loadOperationsHealth(locals.env, { development: dev }),
  };
}) satisfies PageServerLoad;
