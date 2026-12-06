import { error, fail } from '@sveltejs/kit';
import { demoLinkScope, requireLinkForm } from '$lib/server/demo/link-form';
import { requireDemoView } from '$lib/server/demo/view';
import {
  getLink,
  isDemoEditableLink,
  listLinkRules,
} from '$lib/server/links/store';
import {
  parseUtmConfig,
  parseUtmValues,
  previewUtm,
  utmKeys,
  type UtmConfig,
} from '$lib/server/utm';
import { getUtmTemplate, listUtmTemplates } from '$lib/server/utm/templates';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { saveLinkUtm } from './state.server';

const demoTemplate = {
  id: 'demo-newsletter',
  name: 'Sample newsletter',
  values: {
    utm_source: 'newsletter',
    utm_medium: 'email',
    utm_campaign: 'demo',
  },
};

function storedConfig(json: string | null): UtmConfig {
  try {
    return json ? (parseUtmConfig(JSON.parse(json)) ?? {}) : {};
  } catch {
    return {};
  }
}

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
    config: storedConfig(link.utmConfigJson),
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
    const config = storedConfig(result.link.utmConfigJson);
    if (result.target === 'default') {
      if (Object.keys(result.values).length) config.default = result.values;
      else delete config.default;
    } else {
      const rules = { ...config.rules };
      if (Object.keys(result.values).length)
        rules[result.target] = result.values;
      else delete rules[result.target];
      if (Object.keys(rules).length) config.rules = rules;
      else delete config.rules;
    }
    const json = Object.keys(config).length ? JSON.stringify(config) : null;
    const updated = await saveLinkUtm(result.db, {
      actorId: result.actorId,
      demo: result.demo,
      id: result.link.id,
      expected: result.stamp,
      json,
    });
    if (!updated)
      return fail(409, { issue: 'conflict' as const, draft: result.draft });
    return { saved: true, target: result.target };
  },
} satisfies Actions;
