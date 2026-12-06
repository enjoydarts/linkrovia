import {
  getLinkTracking,
  setLinkTracking,
} from '$lib/server/conversions/goals';
import { isEpochSecond, isObject } from '$lib/server/links/api-input';
import {
  invalidFields,
  missingLink,
  payload,
  problem,
  staleLink,
  withJson,
  withScope,
} from '../../../http';
import type { RequestHandler } from './$types';

function trackingResponse(
  tracking: Awaited<ReturnType<typeof getLinkTracking>>,
) {
  if (!tracking) return missingLink();
  const { id, updatedAt, enabled, eligible } = tracking;
  return payload({ id, updatedAt, enabled, eligible });
}

export const GET: RequestHandler = (event) =>
  withScope(event, 'analytics:read', async (db) =>
    trackingResponse(await getLinkTracking(db, event.params.id)),
  );

export const PUT: RequestHandler = (event) =>
  withScope(event, 'conversions:manage', (db, principal) => {
    if (principal.role !== 'owner')
      return problem(
        403,
        'owner_required',
        'Use an API key issued by the owner.',
      );

    return withJson(event, async (body) => {
      if (
        !isObject(body) ||
        Object.keys(body).some(
          (key) => key !== 'enabled' && key !== 'updatedAt',
        )
      )
        return invalidFields({ body: ['Provide enabled and updatedAt.'] });
      const { enabled, updatedAt } = body;
      if (typeof enabled !== 'boolean')
        return invalidFields({ enabled: ['Provide a boolean value.'] });
      if (!isEpochSecond(updatedAt) || updatedAt < 0)
        return invalidFields({
          updatedAt: ['Provide the current updatedAt value.'],
        });

      const current = await getLinkTracking(db, event.params.id);
      if (!current) return missingLink();
      if (current.updatedAt !== updatedAt) return staleLink();
      if (enabled && !current.eligible)
        return invalidFields({
          enabled: ['Conversion tracking requires a 302 or 307 redirect.'],
        });
      if (
        !(await setLinkTracking(db, current.id, enabled, {
          updatedAt,
          actorId: principal.userId,
        }))
      )
        return staleLink();
      return trackingResponse(await getLinkTracking(db, current.id));
    });
  });
