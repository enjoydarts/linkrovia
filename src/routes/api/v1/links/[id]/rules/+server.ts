import {
  isEpochSecond,
  isObject,
  parseRule,
} from '$lib/server/links/api-input';
import {
  getLink,
  listLinkRules,
  updateLinkRules,
  type LinkRuleInput,
} from '$lib/server/links/store';
import {
  invalidFields,
  missingLink,
  payload,
  staleLink,
  withJson,
  withScope,
} from '../../../http';
import { rulesRepresentation } from '../../representation';
import type { RequestHandler } from './$types';

async function rulesResponse(db: D1Database, id: string) {
  const link = await getLink(db, id);
  if (!link) return missingLink();

  const rules = rulesRepresentation(await listLinkRules(db, id));
  return payload({ id, updatedAt: link.updatedAt, rules });
}

export const GET: RequestHandler = (event) =>
  withScope(event, 'links:read', (db) => rulesResponse(db, event.params.id));

export const PUT: RequestHandler = (event) =>
  withScope(event, 'links:write', (db, principal) =>
    withJson(event, async (body) => {
      if (
        !isObject(body) ||
        Object.keys(body).some((key) => key !== 'updatedAt' && key !== 'rules')
      )
        return invalidFields({ body: ['Provide updatedAt and rules.'] });

      const { updatedAt, rules: input } = body;
      if (!isEpochSecond(updatedAt) || updatedAt < 0) {
        return invalidFields({
          updatedAt: ['Provide the current link timestamp.'],
        });
      }
      if (!Array.isArray(input) || input.length > 20) {
        return invalidFields({
          rules: ['Provide an array of up to 20 rules.'],
        });
      }

      const rules: (LinkRuleInput & { id: string | null })[] = [];
      for (const [index, candidate] of input.entries()) {
        if (!isObject(candidate)) {
          return invalidFields({
            ['rules.' + index]: ['Provide a valid rule.'],
          });
        }
        const { id = null, ...fields } = candidate;
        const rule = parseRule(fields);
        if (
          !rule ||
          (id !== null &&
            (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)))
        ) {
          return invalidFields({
            ['rules.' + index]: ['Provide a valid rule.'],
          });
        }
        rules.push({ ...rule, id });
      }

      const id = event.params.id;
      const link = await getLink(db, id);
      if (!link) return missingLink();
      if (link.updatedAt !== updatedAt) return staleLink();

      const result = await updateLinkRules(
        db,
        principal.userId,
        id,
        updatedAt,
        rules,
      );
      if (result.ok) return rulesResponse(db, result.id);
      if (result.code === 'stale_link') return staleLink();
      return invalidFields({
        rules: ['Use unique rule IDs belonging to this link.'],
      });
    }),
  );
