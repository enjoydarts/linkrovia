import type { RequestEvent } from '@sveltejs/kit';
import { hex, randomHex, sha256 } from '../auth/crypto';
import { demoProtectionTrialPrefix, getLink } from '../links/store';

const trialCookie = '__Host-linkrovia_demo_trial';
const trialSeconds = 60 * 60;

type TrialRequest = {
  url: URL;
  cookies: Pick<RequestEvent['cookies'], 'get' | 'set'>;
};

function trialOwner(event: TrialRequest) {
  const value = event.cookies.get(trialCookie);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

async function trialId(owner: string, sourceId: string) {
  return demoProtectionTrialPrefix + hex(await sha256(`${owner}:${sourceId}`));
}

export async function getProtectionTrial(
  event: TrialRequest,
  db: D1Database,
  sourceId: string,
) {
  const owner = trialOwner(event);
  if (!owner) return null;

  const link = await getLink(db, await trialId(owner, sourceId));
  return link?.hostname === event.url.hostname &&
    link.expiresAt !== null &&
    link.expiresAt > Math.floor(Date.now() / 1000)
    ? link
    : null;
}

export async function createProtectionTrial(
  event: TrialRequest,
  db: D1Database,
  sourceId: string,
  expected: number,
) {
  const owner = trialOwner(event) ?? randomHex(32);
  const id = await trialId(owner, sourceId);
  const host = event.url.hostname;
  const trialPattern = `${demoProtectionTrialPrefix}*`;
  await db.batch([
    db
      .prepare(
        `DELETE FROM links WHERE id IN (
           SELECT l.id FROM links l JOIN domains d ON d.id = l.domain_id
           WHERE d.hostname = ? AND l.id GLOB ? AND l.created_by IS NULL
             AND l.expires_at <= unixepoch()
             AND NOT EXISTS (SELECT 1 FROM conversion_goals WHERE link_id = l.id)
             AND NOT EXISTS (SELECT 1 FROM click_attributions WHERE link_id = l.id)
             AND NOT EXISTS (SELECT 1 FROM conversion_receipts WHERE link_id = l.id)
           LIMIT 25
         )`,
      )
      .bind(host, trialPattern),
    db
      .prepare(
        `INSERT INTO links (id, domain_id, slug, destination_url, redirect_type, expires_at)
         SELECT ?, d.id, ?, l.destination_url, 302, unixepoch() + ?
         FROM links l JOIN domains d ON d.id = l.domain_id
         WHERE l.id = ? AND l.updated_at = ? AND l.deleted_at IS NULL
           AND l.protection_mode = 'none' AND l.id NOT GLOB ?
           AND d.hostname = ? AND d.is_active = 1 AND d.connection_status = 'active' AND d.backup_archived_at IS NULL
           AND (SELECT COUNT(*) FROM links
             WHERE domain_id = d.id AND id GLOB ? AND expires_at > unixepoch()) < 500
         ON CONFLICT DO NOTHING`,
      )
      .bind(
        id,
        'trial-' + randomHex(12),
        trialSeconds,
        sourceId,
        expected,
        trialPattern,
        host,
        trialPattern,
      ),
  ]);
  const link = await getLink(db, id);
  if (
    !link ||
    link.hostname !== host ||
    link.expiresAt === null ||
    link.expiresAt <= Math.floor(Date.now() / 1000)
  )
    return null;

  event.cookies.set(trialCookie, owner, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: trialSeconds,
  });
  return link;
}
