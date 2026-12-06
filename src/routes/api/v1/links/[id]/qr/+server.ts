import { qrUrl } from '$lib/server/links/qr';
import {
  ensureDefaultQr,
  getDefaultQr,
  qrLink,
} from '$lib/server/links/qr-store';
import { missingLink, payload, withScope } from '../../../http';
import type { RequestHandler } from './$types';

function representation(
  link: { hostname: string; id: string },
  qr: { token: string } | null,
  origin: URL,
) {
  const path = `/api/v1/links/${encodeURIComponent(link.id)}`;
  return {
    id: link.id,
    qr: qr && {
      url: qrUrl(link.hostname, qr.token, origin),
      svgUrl: `${path}/qr.svg`,
      pngUrl: `${path}/qr.png`,
    },
  };
}

export const GET: RequestHandler = (event) =>
  withScope(event, 'links:read', async (db) => {
    const link = await qrLink(db, event.params.id);
    if (!link) return missingLink();
    return payload(
      representation(link, await getDefaultQr(db, link.id), event.url),
    );
  });

export const POST: RequestHandler = (event) =>
  withScope(event, 'links:write', async (db) => {
    const link = await qrLink(db, event.params.id);
    if (!link) return missingLink();
    const qr = await ensureDefaultQr(db, link.id);
    return qr ? payload(representation(link, qr, event.url)) : missingLink();
  });
