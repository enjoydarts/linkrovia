import {
  demoEditable,
  getLink,
  isDemoEditableLink,
  type DemoLinkScope,
} from './store';

const defaultId = (linkId: string) => `default:${linkId}`;
export async function getDefaultQr(
  db: D1Database,
  linkId: string,
  demo?: DemoLinkScope,
) {
  return db
    .prepare(
      `SELECT token FROM qr_codes WHERE id = ? AND link_id = ?
       ${
         demo
           ? `AND EXISTS (
         SELECT 1 FROM links
         WHERE links.id = qr_codes.link_id AND links.deleted_at IS NULL AND ${demoEditable}
       )`
           : ''
       }`,
    )
    .bind(defaultId(linkId), linkId, ...(demo ? [demo.hostname] : []))
    .first<{ token: string }>();
}
export async function ensureDefaultQr(
  db: D1Database,
  linkId: string,
  demo?: DemoLinkScope,
) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  await db
    .prepare(
      `INSERT INTO qr_codes (id, link_id, token)
       SELECT ?, links.id, ? FROM links
       WHERE links.id = ? AND links.deleted_at IS NULL
       AND ${
         demo
           ? demoEditable
           : `EXISTS (
         SELECT 1 FROM domains WHERE id = links.domain_id AND is_active = 1 AND connection_status = 'active'
       )`
       }
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(defaultId(linkId), token, linkId, ...(demo ? [demo.hostname] : []))
    .run();
  return getDefaultQr(db, linkId, demo);
}
export async function qrLink(db: D1Database, id: string, demo?: DemoLinkScope) {
  const link = await getLink(db, id, { unprotectedOnly: Boolean(demo) });
  if (!link) return null;
  if (demo) {
    return link.hostname === demo.hostname &&
      (await isDemoEditableLink(db, id, demo))
      ? link
      : null;
  }
  const active = await db
    .prepare(
      "SELECT id FROM domains WHERE id = ? AND is_active = 1 AND connection_status = 'active'",
    )
    .bind(link.domainId)
    .first();
  return active ? link : null;
}
