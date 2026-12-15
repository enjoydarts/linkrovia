import { uuidV7 } from '../auth/crypto';
import { screenshotReadiness, type ScreenshotEnv } from './config';
import { getScreenshotSettings } from './settings';

const probeKey = 'screenshots_consumer';

type UsageRow = {
  period_kind: 'day' | 'month';
  attempts: number;
  reserved_seconds: number;
  successes: number;
  failures: number;
  bytes: number;
};

export async function testScreenshotSetup(env: ScreenshotEnv) {
  if (!env.SCREENSHOTS || !env.SCREENSHOT_QUEUE) return 'not_configured';
  const id = uuidV7();
  const createdAt = Math.floor(Date.now() / 1000);
  try {
    const result = await env.DB.prepare(
      `INSERT INTO app_settings (key, json_value)
      VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value, updated_at = unixepoch()
      WHERE json_extract(app_settings.json_value, '$.startedAt') <= ?`,
    )
      .bind(
        probeKey,
        JSON.stringify({ id, startedAt: createdAt, checkedAt: null }),
        createdAt - 60,
      )
      .run();
    if (!result.meta.changes) return 'cooldown';
    await env.SCREENSHOTS.head('screenshots/v1/setup-check');
    await env.SCREENSHOT_QUEUE.send({ jobId: id });
    return 'test_sent';
  } catch {
    return 'unavailable';
  }
}

export async function acceptScreenshotProbe(
  db: D1Database,
  id: string,
  now: number,
) {
  const result = await db
    .prepare(
      `UPDATE app_settings
    SET json_value = json_set(json_value, '$.checkedAt', ?), updated_at = ?
    WHERE key = ? AND json_extract(json_value, '$.id') = ?
      AND json_extract(json_value, '$.checkedAt') IS NULL`,
    )
    .bind(now, now, probeKey, id)
    .run();
  return result.meta.changes === 1;
}

export async function screenshotOverview(env: ScreenshotEnv) {
  const readiness = screenshotReadiness(env);
  const now = new Date().toISOString();
  const [settings, usage, jobs, images, runtime] = await Promise.all([
    getScreenshotSettings(env.DB),
    env.DB.prepare(
      `SELECT period_kind, attempts, reserved_seconds, successes, failures, bytes FROM screenshot_usage
      WHERE (period_kind = 'day' AND bucket = ?) OR (period_kind = 'month' AND bucket = ?)`,
    )
      .bind(now.slice(0, 10), now.slice(0, 7))
      .all<UsageRow>(),
    env.DB.prepare(
      `SELECT COUNT(*) FILTER (WHERE status IN ('pending_dispatch','queued','running','retry_wait')) AS pending,
      MIN(created_at) FILTER (WHERE status IN ('pending_dispatch','queued','running','retry_wait')) AS oldestPendingAt,
      COUNT(*) FILTER (WHERE status = 'failed') AS failedJobs,
      MAX(completed_at) FILTER (WHERE status = 'succeeded') AS lastSucceededAt
      FROM screenshot_jobs`,
    ).first<{
      pending: number;
      oldestPendingAt: number | null;
      failedJobs: number;
      lastSucceededAt: number | null;
    }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS stored, COALESCE(SUM(size_bytes), 0) AS storedBytes,
      (SELECT COUNT(*) FROM screenshot_cleanup) AS cleanupPending
      FROM link_screenshots WHERE object_key IS NOT NULL`,
    ).first<{ stored: number; storedBytes: number; cleanupPending: number }>(),
    env.DB.prepare(
      `SELECT
      (SELECT json_extract(json_value, '$.lastCleanupAt') FROM app_settings WHERE key = 'screenshots_runtime') AS lastCleanupAt,
      (SELECT json_extract(json_value, '$.checkedAt') FROM app_settings WHERE key = 'screenshots_consumer') AS consumerCheckedAt,
      (SELECT json_extract(json_value, '$.startedAt') FROM app_settings WHERE key = 'screenshots_consumer') AS consumerTestAt`,
    ).first<{
      lastCleanupAt: number | null;
      consumerCheckedAt: number | null;
      consumerTestAt: number | null;
    }>(),
  ]);
  const emptyUsage = {
    attempts: 0,
    reserved_seconds: 0,
    successes: 0,
    failures: 0,
    bytes: 0,
  };
  const { epoch: _epoch, purgeToken, ...preferences } = settings;
  return {
    readiness,
    preferences,
    purgePending: !!purgeToken,
    day: usage.results.find((row) => row.period_kind === 'day') ?? emptyUsage,
    month:
      usage.results.find((row) => row.period_kind === 'month') ?? emptyUsage,
    pending: jobs?.pending ?? 0,
    oldestPendingAt: jobs?.oldestPendingAt ?? null,
    failedJobs: jobs?.failedJobs ?? 0,
    lastSucceededAt: jobs?.lastSucceededAt ?? null,
    stored: images?.stored ?? 0,
    storedBytes: images?.storedBytes ?? 0,
    cleanupPending: images?.cleanupPending ?? 0,
    lastCleanupAt: runtime?.lastCleanupAt ?? null,
    consumerCheckedAt: readiness.queue
      ? (runtime?.consumerCheckedAt ?? null)
      : null,
    consumerTestAt: readiness.queue ? (runtime?.consumerTestAt ?? null) : null,
  };
}
