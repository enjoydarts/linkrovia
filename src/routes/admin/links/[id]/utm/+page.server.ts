import { error, fail } from '@sveltejs/kit';
import { demoLinkScope, requireLinkForm } from '$lib/server/demo/link-form';
import { requireDemoView } from '$lib/server/demo/view';
import {
  getLink,
  isDemoEditableLink,
  listLinkRules,
} from '$lib/server/links/store';
import { parseUtmValues, previewUtm, utmKeys } from '$lib/server/utm';
import { getUtmTemplate, listUtmTemplates } from '$lib/server/utm/templates';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
  readStoredLinkUtm,
  replaceDestinationUtm,
  saveLinkUtm,
} from '$lib/server/utm/link-settings';

const demoTemplate = {
  id: 'demo-newsletter',
  name: 'Sample newsletter',
  values: {
    utm_source: 'newsletter',
    utm_medium: 'email',
    utm_campaign: 'demo',
  },
};

async function input(event: RequestEvent) {
  const { db, demo, actorId, form } = await requireLinkForm(event, 32 * 1024);
  const visibility = { unprotectedOnly: Boolean(demo) };
  const link = await getLink(db, event.params.id, visibility);
  if (!link || (demo && link.hostname !== demo.hostname))
    error(404, 'Not found');
  const rules = await listLinkRules(db, link.id, visibility);
  const target = form.get('target') ?? '';
  const rule = rules.find((item) => item.id === target);
  if (target !== 'default' && !rule) return { issue: 'invalid' as const };
  const stamp = form.get('updatedAt') ?? '';
  const values = Object.fromEntries(
    utmKeys.map((key) => [key, form.get(key) ?? '']),
  );
  const draft = {
    target,
    values,
    templateId: form.get('templateId') ?? '',
    updatedAt: stamp,
  };
  if (!/^\d{1,12}$/.test(stamp)) return { issue: 'invalid' as const, draft };
  const overrides = parseUtmValues(values);
  if (!overrides) return { issue: 'invalid' as const, draft };
  const template = demo
    ? draft.templateId === demoTemplate.id
      ? demoTemplate
      : null
    : draft.templateId
      ? await getUtmTemplate(db, draft.templateId)
      : null;
  if (draft.templateId && !template)
    return { issue: 'missingTemplate' as const, draft };
  return {
    db,
    actorId,
    demo,
    link,
    target,
    stamp: Number(stamp),
    draft,
    values: { ...template?.values, ...overrides },
    destination: rule?.destinationUrl ?? link.destinationUrl,
  };
}

export const load = (async (event) => {
  const { db, unprotectedOnly } = requireDemoView(event);
  const demo = demoLinkScope(event);
  const link = await getLink(db, event.params.id, { unprotectedOnly });
  if (!link || (demo && link.hostname !== demo.hostname))
    error(404, 'Not found');
  event.setHeaders({ 'cache-control': 'private, no-store' });
  return {
    link,
    rules: await listLinkRules(db, link.id, { unprotectedOnly }),
    templates: demo ? [demoTemplate] : await listUtmTemplates(db),
    canEditLink: !demo || (await isDemoEditableLink(db, link.id, demo)),
    config: readStoredLinkUtm(link.utmConfigJson),
    utmKeys,
  };
}) satisfies PageServerLoad;

export const actions = {
  preview: async (event) => {
    const result = await input(event);
    if ('issue' in result) return fail(400, result);
    const preview = previewUtm(result.destination, result.values);
    if (!preview)
      return fail(400, { issue: 'invalid' as const, draft: result.draft });
    return { preview, draft: result.draft };
  },
  save: async (event) => {
    const result = await input(event);
    if ('issue' in result) return fail(400, result);
    if (
      result.demo &&
      !(await isDemoEditableLink(result.db, result.link.id, result.demo))
    )
      error(403, 'Forbidden');
    const config = replaceDestinationUtm(
      result.link.utmConfigJson,
      result.target === 'default' ? null : result.target,
      result.values,
    );
    const updated = await saveLinkUtm(result.db, {
      actorId: result.actorId,
      demo: result.demo,
      id: result.link.id,
      expected: result.stamp,
      json: config ? JSON.stringify(config) : null,
    });
    if (!updated)
      return fail(409, { issue: 'conflict' as const, draft: result.draft });
    return { saved: true, target: result.target };
  },
} satisfies Actions;
