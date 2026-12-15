import { hex, sha256 } from '../auth/crypto';
import type { ScreenshotEnv } from './config';
import { screenshotReadiness } from './config';
import { getScreenshotSettings } from './settings';
import {
  getScreenshotOwnHosts,
  screenshotTarget,
  screenshotTargetHash,
  type ScreenshotTargetLink,
} from './target';

type ScreenshotRow = ScreenshotTargetLink & {
  id: string;
  generation_id: string | null;
  target_hash: string | null;
  status: 'idle' | 'queued' | 'running' | 'ready' | 'failed' | 'blocked' | null;
  object_key: string | null;
  object_etag: string | null;
  size_bytes: number | null;
  captured_at: number | null;
  width: number | null;
  height: number | null;
  last_error_code: string | null;
  next_retry_at: number | null;
  job_epoch: string | null;
};

type ScreenshotList = {
  available: boolean;
  shown: boolean;
  byLink: Record<string, { version: string | null; busy: boolean }>;
};

const fields = `SELECT l.id, l.destination_url, l.protection_mode, l.is_active, l.starts_at,
  l.expires_at, l.deleted_at,
  (d.is_active = 1 AND d.connection_status = 'active' AND d.backup_archived_at IS NULL) AS domain_public,
  s.generation_id, s.target_hash, s.status, s.object_key,
  s.object_etag, s.size_bytes, s.captured_at, s.width, s.height, s.last_error_code,
  s.next_retry_at, j.settings_epoch AS job_epoch
  FROM links l JOIN domains d ON d.id = l.domain_id
  LEFT JOIN link_screenshots s ON s.link_id = l.id
  LEFT JOIN screenshot_jobs j ON j.id = s.current_job_id`;

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function imageVersion(row: ScreenshotRow) {
  if (!row.object_key || !row.object_etag) return null;
  const prefix = `screenshots/v1/${row.id}/`;
  if (
    !row.object_key.startsWith(prefix) ||
    !/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.jpg$/.test(
      row.object_key.slice(prefix.length),
    )
  )
    return null;
  return hex(await sha256(`${row.object_key}\n${row.object_etag}`));
}

export async function readScreenshotView(
  env: ScreenshotEnv,
  id: string,
  requestHost: string,
) {
  const [row, settings, ownHosts] = await Promise.all([
    env.DB.prepare(`${fields} WHERE l.id = ? AND l.deleted_at IS NULL`)
      .bind(id)
      .first<ScreenshotRow>(),
    getScreenshotSettings(env.DB),
    getScreenshotOwnHosts(env.DB, requestHost),
  ]);
  if (!row) return null;
  const target = screenshotTarget(row, nowSeconds(), ownHosts);
  const { state } = screenshotReadiness(env);
  const eligibility = target.error ?? null;
  const errorCode =
    eligibility ??
    (state === 'ready'
      ? !settings.enabled
        ? 'feature_disabled'
        : null
      : state);
  const validTarget =
    target.url &&
    !errorCode &&
    row.target_hash === (await screenshotTargetHash(target.url));
  const version = validTarget ? await imageVersion(row) : null;
  const staleJob =
    (row.status === 'queued' || row.status === 'running') &&
    row.job_epoch !== settings.epoch;
  return {
    status: errorCode
      ? ('blocked' as const)
      : validTarget && !staleJob
        ? (row.status ?? 'idle')
        : version
          ? 'ready'
          : 'idle',
    eligibility,
    errorCode:
      errorCode ?? (validTarget && !staleJob ? row.last_error_code : null),
    targetHost: target.url?.hostname ?? null,
    canGenerate: !errorCode && !settings.purgeToken,
    canDelete: !!row.generation_id,
    hasImage: version !== null,
    version,
    capturedAt: version ? row.captured_at : null,
    width: version ? row.width : null,
    height: version ? row.height : null,
    nextRetryAt: validTarget && !staleJob ? row.next_retry_at : null,
  };
}

export async function listScreenshotViews(
  env: ScreenshotEnv,
  ids: string[],
  requestHost: string,
  show: boolean | null,
): Promise<ScreenshotList> {
  const empty = { available: false, shown: false, byLink: {} };
  if (screenshotReadiness(env).state !== 'ready') return empty;
  const settings = await getScreenshotSettings(env.DB);
  if (!settings.enabled) return empty;
  if (!(show ?? settings.listThumbnails) || ids.length === 0) {
    return {
      available: true,
      shown: show ?? settings.listThumbnails,
      byLink: {},
    };
  }
  const [{ results }, ownHosts] = await Promise.all([
    env.DB.prepare(
      `${fields} WHERE l.id IN (SELECT value FROM json_each(?)) AND s.link_id IS NOT NULL`,
    )
      .bind(JSON.stringify(ids))
      .all<ScreenshotRow>(),
    getScreenshotOwnHosts(env.DB, requestHost),
  ]);
  const now = nowSeconds();
  const entries = await Promise.all(
    results.map(async (row) => {
      const target = screenshotTarget(row, now, ownHosts);
      const validTarget =
        target.url &&
        row.target_hash === (await screenshotTargetHash(target.url));
      const version = validTarget ? await imageVersion(row) : null;
      const busy =
        !!validTarget &&
        row.job_epoch === settings.epoch &&
        (row.status === 'queued' || row.status === 'running');
      return [row.id, { version, busy }] as const;
    }),
  );
  return {
    available: true,
    shown: true,
    byLink: Object.fromEntries(entries) as Record<
      string,
      { version: string | null; busy: boolean }
    >,
  };
}

export async function readScreenshotObject(
  env: ScreenshotEnv,
  id: string,
  requestHost: string,
  version: string,
) {
  const bucket = env.SCREENSHOTS;
  if (
    !bucket ||
    screenshotReadiness(env).state !== 'ready' ||
    !/^[a-f0-9]{64}$/.test(version)
  )
    return null;
  const ownHosts = await getScreenshotOwnHosts(env.DB, requestHost);
  async function readCurrent() {
    const row = await env.DB.prepare(
      `${fields} WHERE l.id = ? AND s.object_key IS NOT NULL AND EXISTS (
      SELECT 1 FROM app_settings WHERE key = 'screenshots' AND json_valid(json_value)
      AND json_extract(json_value, '$.enabled') = 1 AND json_extract(json_value, '$.purgeToken') IS NULL
    )`,
    )
      .bind(id)
      .first<ScreenshotRow>();
    if (!row) return null;
    const target = screenshotTarget(row, nowSeconds(), ownHosts);
    return target.url &&
      row.target_hash === (await screenshotTargetHash(target.url)) &&
      (await imageVersion(row)) === version
      ? row
      : null;
  }
  const row = await readCurrent();
  if (!row?.object_key || row.size_bytes === null) return null;
  const object = await bucket.get(row.object_key);
  if (!object) return null;
  if (
    object.etag !== row.object_etag ||
    object.size !== row.size_bytes ||
    !(await readCurrent())
  ) {
    void object.body.cancel().catch(() => undefined);
    return null;
  }
  return object;
}

export async function deleteScreenshot(db: D1Database, id: string) {
  await db.batch([
    db
      .prepare(
        `UPDATE screenshot_jobs SET status = 'cancelled', last_error_code = 'cancelled',
      completed_at = unixepoch(), updated_at = unixepoch(), lease_token = NULL, lease_expires_at = NULL
      WHERE link_id = ? AND status IN ('pending_dispatch', 'queued', 'running', 'retry_wait')`,
      )
      .bind(id),
    db.prepare('DELETE FROM link_screenshots WHERE link_id = ?').bind(id),
  ]);
}
