import { hex, sha256 } from '../auth/crypto';
import { parseDestinationUrl } from '../security/url-policy';

export type ScreenshotTargetLink = {
  destination_url: string;
  protection_mode: string;
  is_active: number;
  domain_public: number;
  starts_at: number | null;
  expires_at: number | null;
  deleted_at: number | null;
};

export type ScreenshotTargetError =
  | 'protected_link'
  | 'inactive_link'
  | 'unsupported_target'
  | 'private_network'
  | 'own_host';

const secretSegment =
  /(?:^|[-_.])(?:token|signature|password|secret|api[-_]?key|bearer|reset|invite|magic[-_]?link|credential)(?:$|[-_.=])/i;
const opaqueSegment =
  /^(?:[a-f0-9]{32,}|[\w~+/-]{48,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)$/i;

export function screenshotTarget(
  link: ScreenshotTargetLink,
  now: number,
  ownHosts: ReadonlySet<string>,
) {
  if (link.protection_mode !== 'none')
    return { error: 'protected_link' } as const;
  if (
    link.deleted_at !== null ||
    link.is_active !== 1 ||
    link.domain_public !== 1 ||
    (link.starts_at !== null && link.starts_at > now) ||
    (link.expires_at !== null && link.expires_at <= now)
  )
    return { error: 'inactive_link' } as const;
  const url = parseDestinationUrl(link.destination_url);
  if (!url) return { error: 'private_network' } as const;
  if (ownHosts.has(url.hostname) || url.hostname.endsWith('.workers.dev')) {
    return { error: 'own_host' } as const;
  }
  if (url.protocol !== 'https:' || url.port || /[?#]/.test(url.href)) {
    return { error: 'unsupported_target' } as const;
  }
  try {
    const segments = decodeURIComponent(url.pathname).split(/[\/\\;]/);
    if (
      segments.some(
        (part) =>
          /[%\x00-\x1f\x7f]/.test(part) ||
          secretSegment.test(part) ||
          opaqueSegment.test(part),
      )
    ) {
      return { error: 'unsupported_target' } as const;
    }
  } catch {
    return { error: 'unsupported_target' } as const;
  }
  return { url } as const;
}

export function getScreenshotTargetLink(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT l.destination_url, l.protection_mode, l.is_active, l.starts_at, l.expires_at, l.deleted_at,
      (d.is_active = 1 AND d.connection_status = 'active' AND d.backup_archived_at IS NULL) AS domain_public
      FROM links l JOIN domains d ON d.id = l.domain_id WHERE l.id = ?`,
    )
    .bind(id)
    .first<ScreenshotTargetLink>();
}

export async function getScreenshotOwnHosts(
  db: D1Database,
  requestHost?: string,
) {
  const { results } = await db
    .prepare(
      `SELECT hostname FROM domains
      UNION SELECT deployment_hostname FROM setup_state WHERE deployment_hostname IS NOT NULL
      UNION SELECT management_hostname FROM setup_state WHERE management_hostname IS NOT NULL`,
    )
    .all<{ hostname: string }>();
  const hosts = new Set(
    results.map(({ hostname }) => hostname.toLowerCase().replace(/\.$/, '')),
  );
  if (requestHost) hosts.add(requestHost.toLowerCase().replace(/\.$/, ''));
  return hosts;
}

export async function screenshotTargetHash(url: URL) {
  return hex(await sha256(`screenshot-v1\n${url.href}`));
}
