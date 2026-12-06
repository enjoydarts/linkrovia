import { applyLinkUtm, parseLinkUtmInput } from '$lib/server/utm/link-settings';
import {
  invalidFields,
  missingLink,
  payload,
  staleLink,
  withJson,
  withScope,
} from '../../../http';
import { missingTemplate } from '../../../utm/templates/response';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = (event) =>
  withScope(event, 'links:write', (db, principal) =>
    withJson(event, async (body) => {
      const input = parseLinkUtmInput(body);
      if (!input)
        return invalidFields({
          body: [
            'Provide updatedAt, optional ruleId or templateId, and supported UTM values.',
          ],
        });
      const result = await applyLinkUtm(
        db,
        event.params.id,
        principal.userId,
        input,
      );
      switch (result.code) {
        case 'link_not_found':
          return missingLink();
        case 'stale_link':
          return staleLink();
        case 'template_not_found':
          return missingTemplate();
        case 'invalid_rule':
          return invalidFields({ ruleId: ['Select a rule on this link.'] });
        case 'utm_config_too_large':
          return invalidFields({
            values: ['The combined UTM settings are too large.'],
          });
        default:
          return payload(result);
      }
    }),
  );
