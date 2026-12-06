import { error, fail } from '@sveltejs/kit';
import { requireLinkForm } from '$lib/server/demo/link-form';
import {
  createProtectionTrial,
  getProtectionTrial,
} from '$lib/server/demo/protection-trial';
import { requireDemoView } from '$lib/server/demo/view';
import { shortUrl } from '$lib/server/links/form';
import { setLinkProtection } from '$lib/server/links/protection';
import { getLink } from '$lib/server/links/store';
import { allowAuthAttempt } from '$lib/server/security/rate-limit';
import type { Actions, PageServerLoad } from './$types';

export const load = (async (event) => {
  const { db, unprotectedOnly } = requireDemoView(event);
  const source = await getLink(db, event.params.id, { unprotectedOnly });
  if (!source) error(404, 'Not found');
  const trial = event.locals.demoGuest
    ? await getProtectionTrial(event, db, source.id)
    : null;
  return {
    link: trial ?? source,
    trialUrl: trial && shortUrl(trial, event.url),
    locale: event.locals.locale,
  };
}) satisfies PageServerLoad;

export const actions = {
  default: async (event) => {
    const { db, actorId, form, demo } = await requireLinkForm(event);
    const stamp = form.get('updatedAt');
    if (!stamp || !/^\d{1,12}$/.test(stamp))
      return fail(400, { code: 'invalid_input' });
    const password = form.get('password') ?? '';
    const mode = form.get('mode');
    if (
      mode !== 'none' &&
      mode !== 'password' &&
      mode !== 'one_time' &&
      mode !== 'password_one_time'
    )
      return fail(400, { code: 'invalid_input' });
    const sourceId = event.params.id;
    let id = sourceId;
    let expected = Number(stamp);
    if (
      password &&
      !(await allowAuthAttempt(event, `link-protection:${actorId ?? 'demo'}`))
    )
      return fail(429, { code: 'rate_limit' });
    if (demo) {
      const source = await getLink(db, sourceId, { unprotectedOnly: true });
      if (!source || source.hostname !== demo.hostname) error(404, 'Not found');
      const trial = await getProtectionTrial(event, db, sourceId);
      if (trial) {
        id = trial.id;
      } else {
        if (source.updatedAt !== expected)
          return fail(409, { code: 'stale_link' });
        const created = await createProtectionTrial(
          event,
          db,
          sourceId,
          expected,
        );
        if (!created) return fail(409, { code: 'trial_unavailable' });
        id = created.id;
        expected = created.updatedAt;
      }
    }
    const result = await setLinkProtection(
      db,
      actorId,
      id,
      expected,
      mode,
      password,
    );
    return result.ok
      ? { saved: true }
      : fail(result.code === 'stale_link' ? 409 : 400, { code: result.code });
  },
} satisfies Actions;
