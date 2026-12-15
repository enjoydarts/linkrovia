import { screenshotMutation } from '$lib/server/screenshots/link-mutations';
import { error, fail, redirect } from '@sveltejs/kit';
import { screenshotSession } from '$lib/server/screenshots/admin';
import { readScreenshotView } from '$lib/server/screenshots/view';
import {
  demoLinkScope,
  linkFormDomains,
  requireLinkForm,
} from '$lib/server/demo/link-form';
import { requireDemoView } from '$lib/server/demo/view';
import {
  getLink,
  isDemoEditableLink,
  removeLink,
  updateLink,
} from '$lib/server/links/store';
import {
  effectiveTimeZone,
  parseLinkForm,
  requireForm,
  shortUrl,
} from '$lib/server/links/form';
import type { Actions, PageServerLoad } from './$types';

export const load = (async (event) => {
  const { db, session, unprotectedOnly } = requireDemoView(event);
  const link = await getLink(db, event.params.id, { unprotectedOnly });
  if (!link) error(404, 'Not found');
  const demo = demoLinkScope(event);
  event.setHeaders({ 'cache-control': 'private, no-store' });
  return {
    locale: event.locals.locale,
    screenshot: screenshotSession(event)
      ? await readScreenshotView(
          event.locals.env,
          link.id,
          event.url.hostname,
        ).catch(() => null)
      : null,
    canEditLink: !demo || (await isDemoEditableLink(db, link.id, demo)),
    domains: await linkFormDomains(event, db),
    link: { ...link, shortUrl: shortUrl(link, event.url) },
    timeZone: await effectiveTimeZone(db, session?.user.timezone ?? null),
  };
}) satisfies PageServerLoad;
function expected(value: string | null) {
  return value && /^\d{1,12}$/.test(value) ? Number(value) : null;
}
export const actions = {
  save: async (event) => {
    const { db, form, actorId, userTimezone, demo } =
      await requireLinkForm(event);
    const stamp = expected(form.get('updatedAt'));
    const parsed = await parseLinkForm(
      form,
      db,
      await effectiveTimeZone(db, userTimezone),
      true,
    );
    if ('code' in parsed) return fail(400, parsed);
    if (stamp === null)
      return fail(400, { code: 'invalid_input', values: parsed.values });
    const result = await updateLink(
      db,
      actorId,
      event.params.id,
      stamp,
      parsed.input,
      demo,
      screenshotMutation(event),
    );
    if (!result.ok)
      return fail(result.code === 'stale_link' ? 409 : 400, {
        code: result.code === 'stale_link' ? 'conflict' : result.code,
        values: parsed.values,
      });
    redirect(303, `/admin/links/${result.id}`);
  },
  remove: async (event) => {
    const { db, session, form } = await requireForm(event);
    const stamp = expected(form.get('updatedAt'));
    if (stamp === null) return fail(400, { code: 'invalid_input' });
    if (!(await removeLink(db, session.user.id, event.params.id, stamp)))
      return fail(409, { code: 'conflict' });
    redirect(303, '/admin/links');
  },
} satisfies Actions;
