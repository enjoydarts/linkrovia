import { error } from '@sveltejs/kit';
import { demoLinkScope } from '$lib/server/demo/link-form';
import { requireDemoView } from '$lib/server/demo/view';
import { qrResponse } from '$lib/server/links/qr-response';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const { db } = requireDemoView(event);
  const format = event.params.format;
  if (format !== 'svg' && format !== 'png') error(404, 'Not found');
  return (
    (await qrResponse(
      db,
      event.params.id,
      event.url,
      format,
      demoLinkScope(event),
    )) ?? error(404, 'Not found')
  );
};
