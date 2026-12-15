import { screenshotMutation } from '$lib/server/screenshots/link-mutations';
import { fail, redirect } from '@sveltejs/kit';
import {
  getAssistanceStatus,
  readLinkSuggestions,
  suggestLinkDetails,
} from '$lib/server/ai/assistance';
import { isPageMetadataEnabled } from '$lib/server/db/preferences';
import { linkFormDomains, requireLinkForm } from '$lib/server/demo/link-form';
import { requireDemoView } from '$lib/server/demo/view';
import { canReadPageMetadata } from '$lib/server/links/page-metadata';
import { readPublicPageMetadata } from '$lib/server/links/public-page-metadata';
import { createLink } from '$lib/server/links/store';
import {
  effectiveTimeZone,
  formValues,
  parseLinkForm,
  requireForm,
} from '$lib/server/links/form';
import { parseDestinationUrl } from '$lib/server/security/url-policy';
import { allowAuthAttempt } from '$lib/server/security/rate-limit';
import type { Actions, PageServerLoad } from './$types';

export const load = (async (event) => {
  const { db, session } = requireDemoView(event);
  event.setHeaders({ 'cache-control': 'private, no-store' });
  return {
    metadataAvailable:
      !event.locals.demoGuest &&
      canReadPageMetadata(event.url, event.locals.env) &&
      (await isPageMetadataEnabled(db)),
    locale: event.locals.locale,
    domains: await linkFormDomains(event, db),
    link: null,
    timeZone: await effectiveTimeZone(db, session?.user.timezone ?? null),
    assistance: await getAssistanceStatus(
      session ? db : undefined,
      session ? event.locals.env.AI : undefined,
    ),
  };
}) satisfies PageServerLoad;
export const actions = {
  create: async (event) => {
    const { db, form, actorId, userTimezone, demo } =
      await requireLinkForm(event);
    const parsed = await parseLinkForm(
      form,
      db,
      await effectiveTimeZone(db, userTimezone),
      false,
    );
    if ('code' in parsed) return fail(400, parsed);
    const result = await createLink(
      db,
      actorId,
      parsed.input,
      demo,
      screenshotMutation(event),
    );
    if (!result.ok)
      return fail(result.code === 'demo_limit' ? 409 : 400, {
        code: result.code,
        values: parsed.values,
      });
    redirect(303, `/admin/links/${result.id}`);
  },
  suggest: async (event) => {
    const { db, session, form } = await requireForm(event);
    const { env, locale } = event.locals;
    const values = formValues(form);
    const description = form.get('aiDescription') ?? '';
    const destination = values.destinationUrl.trim();
    if (!parseDestinationUrl(destination))
      return fail(400, {
        values,
        suggestion: {
          code: 'missing_destination' as const,
          description: description.slice(0, 700),
        },
      });
    try {
      const metadata =
        !event.locals.demoGuest &&
        canReadPageMetadata(event.url, env) &&
        (await isPageMetadataEnabled(db)) &&
        (await allowAuthAttempt(event, `page-metadata:${session.user.id}`, {
          byAddress: false,
        }).catch(() => false))
          ? readPublicPageMetadata
          : undefined;
      const { code, result } = await suggestLinkDetails(
        db,
        env.AI,
        session.user.id,
        locale,
        form.get('title') ?? '',
        description,
        destination,
        metadata,
      );
      const suggestion = {
        code,
        result,
        description: description.slice(0, 700),
      };
      if (result) return { values, suggestion };
      return fail(409, { values, suggestion });
    } catch {
      return fail(503, {
        values,
        suggestion: {
          code: 'failed' as const,
          description: description.slice(0, 700),
        },
      });
    }
  },
  applySuggestions: async (event) => {
    const { form } = await requireForm(event);
    const values = formValues(form);
    const result = readLinkSuggestions(form.get('aiSuggestions'));
    if (!result)
      return fail(400, {
        values,
        suggestion: { code: 'failed' as const, description: '' },
      });
    const { title, slug, tags } = result;
    return {
      values: { ...values, title, slug, tags: tags.join(', ') },
      applied: true,
    };
  },
} satisfies Actions;
