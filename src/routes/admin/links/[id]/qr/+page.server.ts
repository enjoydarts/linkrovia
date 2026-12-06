import { error, redirect } from '@sveltejs/kit';
import { demoLinkScope, requireLinkForm } from '$lib/server/demo/link-form';
import { requireDemoView } from '$lib/server/demo/view';
import {
  ensureDefaultQr,
  getDefaultQr,
  qrLink,
} from '$lib/server/links/qr-store';
import { qrUrl } from '$lib/server/links/qr';
import { getLink } from '$lib/server/links/store';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  const { db } = requireDemoView(event);
  const demo = demoLinkScope(event);
  const id = event.params.id;
  const qrTarget = await qrLink(db, id, demo);
  const link =
    qrTarget ??
    (demo ? await getLink(db, id, { unprotectedOnly: true }) : null);
  if (!link) error(404, 'Not found');
  const qr = qrTarget ? await getDefaultQr(db, id, demo) : null;
  event.setHeaders({ 'cache-control': 'private, no-store' });
  return {
    locale: event.locals.locale,
    link: { id: link.id, slug: link.slug, title: link.title },
    canCreate: qrTarget !== null,
    url: qr ? qrUrl(link.hostname, qr.token, event.url) : null,
  };
};
export const actions: Actions = {
  create: async (event) => {
    const { db, demo } = await requireLinkForm(event);
    const link = await qrLink(db, event.params.id, demo);
    if (!link || !(await ensureDefaultQr(db, link.id, demo)))
      error(404, 'Not found');
    redirect(303, `/admin/links/${encodeURIComponent(link.id)}/qr`);
  },
};
