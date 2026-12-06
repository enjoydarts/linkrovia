import { uuidV7 } from '../auth/crypto';
import { isEpochSecond, isObject } from '../links/api-input';
import {
  demoEditable,
  getLink,
  listLinkRules,
  type DemoLinkScope,
} from '../links/store';
import {
  parseUtmConfig,
  parseUtmValues,
  type UtmConfig,
  type UtmValues,
} from './index';
import { getUtmTemplate } from './templates';

type LinkUtmWrite = {
  actorId: string | null;
  id: string;
  expected: number;
  json: string | null;
  demo?: DemoLinkScope;
};

export async function saveLinkUtm(
  db: D1Database,
  { actorId, id, expected, json, demo }: LinkUtmWrite,
): Promise<number | null> {
  const [updated] = await db.batch<{ updatedAt: number }>([
    db
      .prepare(
        `UPDATE links SET utm_config_json = ?, updated_at = MAX(unixepoch(), updated_at + 1)
         WHERE id = ? AND updated_at = ? AND deleted_at IS NULL
         ${demo ? `AND ${demoEditable}` : ''}
         RETURNING updated_at AS updatedAt`,
      )
      .bind(json, id, expected, ...(demo ? [demo.hostname] : [])),
    db
      .prepare(
        "INSERT INTO audit_events (id, user_id, action, entity_type, entity_id) SELECT ?, ?, 'link.updated', 'link', ? WHERE changes() = 1",
      )
      .bind(uuidV7(), demo ? null : actorId, id),
  ]);
  return updated.results[0]?.updatedAt ?? null;
}

export function readStoredLinkUtm(json: string | null): UtmConfig {
  try {
    return json ? (parseUtmConfig(JSON.parse(json)) ?? {}) : {};
  } catch {
    return {};
  }
}

export function replaceDestinationUtm(
  json: string | null,
  ruleId: string | null,
  values: UtmValues,
  liveRuleIds?: ReadonlySet<string>,
): UtmConfig | null {
  const config = readStoredLinkUtm(json);
  const rules = Object.fromEntries(
    Object.entries(config.rules ?? {}).filter(
      ([id]) => !liveRuleIds || liveRuleIds.has(id),
    ),
  );
  const hasValues = Object.keys(values).length > 0;
  if (ruleId === null) {
    if (hasValues) config.default = values;
    else delete config.default;
  } else {
    if (hasValues) rules[ruleId] = values;
    else delete rules[ruleId];
  }
  if (Object.keys(rules).length) config.rules = rules;
  else delete config.rules;
  return Object.keys(config).length ? config : null;
}

function isOptionalId(id: unknown): id is string | null | undefined {
  return (
    id === undefined ||
    id === null ||
    (typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id))
  );
}

export function parseLinkUtmInput(value: unknown) {
  if (!isObject(value)) return null;
  const { updatedAt, ruleId, templateId, values } = value;
  if (
    Object.keys(value).some(
      (key) => !['updatedAt', 'ruleId', 'templateId', 'values'].includes(key),
    ) ||
    !isEpochSecond(updatedAt) ||
    updatedAt < 0 ||
    !isOptionalId(ruleId) ||
    !isOptionalId(templateId)
  )
    return null;
  const overrides = values === undefined ? {} : parseUtmValues(values);
  return overrides
    ? {
        updatedAt,
        ruleId: ruleId ?? null,
        templateId: templateId ?? null,
        values: overrides,
      }
    : null;
}

type LinkUtmInput = NonNullable<ReturnType<typeof parseLinkUtmInput>>;

export async function applyLinkUtm(
  db: D1Database,
  id: string,
  actorId: string,
  input: LinkUtmInput,
) {
  const link = await getLink(db, id);
  if (!link) return { code: 'link_not_found' as const };
  if (link.updatedAt !== input.updatedAt)
    return { code: 'stale_link' as const };
  const ruleIds = new Set((await listLinkRules(db, id)).map((rule) => rule.id));
  if (input.ruleId !== null && !ruleIds.has(input.ruleId))
    return { code: 'invalid_rule' as const };

  const template = input.templateId
    ? await getUtmTemplate(db, input.templateId)
    : null;
  if (input.templateId && !template)
    return { code: 'template_not_found' as const };

  const utmConfig = replaceDestinationUtm(
    link.utmConfigJson,
    input.ruleId,
    { ...template?.values, ...input.values },
    ruleIds,
  );
  const json = utmConfig ? JSON.stringify(utmConfig) : null;
  // Keep the saved configuration readable by applyUtmConfig on redirects.
  if (json && json.length > 65_536)
    return { code: 'utm_config_too_large' as const };
  const updatedAt = await saveLinkUtm(db, {
    id,
    actorId,
    expected: input.updatedAt,
    json,
  });
  if (updatedAt === null) return { code: 'stale_link' as const };
  return { id, updatedAt, utmConfig };
}
