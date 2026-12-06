import { checkGuardianLink } from '$lib/server/links/guardian';
import { getLink } from '$lib/server/links/store';
import { missingLink, payload, withScope } from '../../../http';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  withScope(
    event,
    'links:read',
    async (db) => {
      const link = await getLink(db, event.params.id);
      if (!link) return missingLink();
      return payload({
        id: link.id,
        result: await checkGuardianLink(db, link),
      });
    },
    { limitByKey: true },
  );
