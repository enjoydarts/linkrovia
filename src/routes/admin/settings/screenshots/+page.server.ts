import { error, fail, redirect } from '@sveltejs/kit';
import {
  screenshotForm,
  screenshotSession,
} from '$lib/server/screenshots/admin';
import { screenshotReadiness } from '$lib/server/screenshots/config';
import {
  screenshotOverview,
  testScreenshotSetup,
} from '$lib/server/screenshots/diagnostics';
import {
  changeScreenshotSettings,
  screenshotLimits,
  screenshotPreferences,
} from '$lib/server/screenshots/settings';
import type { Actions, PageServerLoad } from './$types';

const page = '/admin/settings/screenshots';

export const load = (async (event) => {
  if (screenshotSession(event)?.user.role !== 'owner') error(404, 'Not found');
  event.depends('app:screenshot-overview');
  event.setHeaders({ 'cache-control': 'private, no-store' });
  const result = event.url.searchParams.get('result');
  return {
    locale: event.locals.locale,
    overview: await screenshotOverview(event.locals.env),
    limits: screenshotLimits,
    result:
      result === 'saved' ||
      result === 'test_sent' ||
      result === 'purge_requested'
        ? result
        : null,
  };
}) satisfies PageServerLoad;

export const actions = {
  save: async (event) => {
    const auth = await screenshotForm(event, true);
    if (!auth) error(403, 'Forbidden');
    const preferences = screenshotPreferences(auth.form);
    if (!preferences) return fail(400, { screenshotError: 'invalid_input' });
    const env = event.locals.env;
    const result = await changeScreenshotSettings(
      env.DB,
      auth.session.user.id,
      preferences,
      {
        canEnable: screenshotReadiness(env).state === 'ready',
        confirmedIncrease: auth.form.get('confirmIncrease') === 'on',
      },
    );
    if (result !== 'saved') return fail(409, { screenshotError: result });
    redirect(303, `${page}?result=saved`);
  },
  test: async (event) => {
    if (!(await screenshotForm(event, true))) error(403, 'Forbidden');
    const result = await testScreenshotSetup(event.locals.env);
    if (result !== 'test_sent')
      return fail(result === 'cooldown' ? 429 : 503, {
        screenshotTestError: result,
      });
    redirect(303, `${page}?result=test_sent`);
  },
  purge: async (event) => {
    const auth = await screenshotForm(event, true);
    if (!auth) error(403, 'Forbidden');
    if (auth.form.get('confirm') !== 'on')
      return fail(400, { screenshotError: 'invalid_input' });
    const result = await changeScreenshotSettings(
      event.locals.env.DB,
      auth.session.user.id,
      'purge',
      {
        canEnable: false,
        confirmedIncrease: false,
      },
    );
    if (result !== 'saved') return fail(409, { screenshotError: result });
    redirect(303, `${page}?result=purge_requested`);
  },
} satisfies Actions;
