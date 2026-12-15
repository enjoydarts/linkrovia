import { dispatchScreenshotJob } from './jobs';
import { getScreenshotSettings } from './settings';
import { uuidV7 } from '../auth/crypto';
import type { ScreenshotEnv } from './config';

const jobLifetimeSeconds = 24 * 60 * 60;
const staleQueueSeconds = 120;
const cleanupGraceSeconds = 24 * 60 * 60;
const runtimeLeaseSeconds = 300;
const recoveryBatchSize = 20;
const pointerBatchSize = 50;
const r2DeleteBudget = 50;
const historyBatchSize = 500;
const screenshotPrefix = 'screenshots/v1/';
const objectKeyPattern =
  /^screenshots\/v1\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/;

type RuntimeState = {
  orphanCursor: string | null;
  lastCleanupAt: number | null;
  leaseUntil: number | null;
  leaseToken: string | null;
};

const emptyRuntime: RuntimeState = {
  orphanCursor: null,
  lastCleanupAt: null,
  leaseUntil: null,
  leaseToken: null,
};

type RuntimeRow = { json_value: string };
type JobRow = { id: string; status: string; attempt_count: number };
type CleanupRow = { id: number; object_key: string; attempt_count: number };
type ListedObject = { key: string; uploaded: Date };

function parseRuntime(value: string | null): RuntimeState {
  if (!value) return emptyRuntime;
  try {
    const state = JSON.parse(value) as Partial<RuntimeState>;
    return {
      orphanCursor:
        typeof state.orphanCursor === 'string' ? state.orphanCursor : null,
      lastCleanupAt:
        typeof state.lastCleanupAt === 'number' ? state.lastCleanupAt : null,
      leaseUntil:
        typeof state.leaseUntil === 'number' ? state.leaseUntil : null,
      leaseToken:
        typeof state.leaseToken === 'string' ? state.leaseToken : null,
    };
  } catch {
    return emptyRuntime;
  }
}

async function readRuntime(db: D1Database) {
  const row = await db
    .prepare(
      "SELECT json_value FROM app_settings WHERE key = 'screenshots_runtime'",
    )
    .first<RuntimeRow>();
  return {
    raw: row?.json_value ?? null,
    state: parseRuntime(row?.json_value ?? null),
  };
}

async function saveRuntime(
  db: D1Database,
  previous: string | null,
  state: RuntimeState,
) {
  const result = await db
    .prepare(
      `INSERT INTO app_settings (key, json_value)
       SELECT 'screenshots_runtime', ?
       WHERE ? IS (SELECT json_value FROM app_settings WHERE key = 'screenshots_runtime')
       ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value, updated_at = unixepoch()`,
    )
    .bind(JSON.stringify(state), previous)
    .run();
  return result.meta.changes === 1;
}

async function claimMaintenance(db: D1Database, now: number) {
  const current = await readRuntime(db);
  if (current.state.leaseUntil !== null && current.state.leaseUntil > now)
    return null;
  const token = uuidV7();
  const next = {
    ...current.state,
    leaseUntil: now + runtimeLeaseSeconds,
    leaseToken: token,
  };
  return (await saveRuntime(db, current.raw, next)) ? next : null;
}

async function releaseMaintenance(
  db: D1Database,
  token: string,
  now: number,
  successful: boolean,
) {
  const current = await readRuntime(db);
  if (current.state.leaseToken !== token) return;
  await saveRuntime(db, current.raw, {
    ...current.state,
    leaseUntil: null,
    leaseToken: null,
    lastCleanupAt: successful ? now : current.state.lastCleanupAt,
  });
}

async function failExpiredJobs(db: D1Database, now: number, limit: number) {
  const result = await db
    .prepare(
      `UPDATE screenshot_jobs
       SET status = 'failed', completed_at = ?, updated_at = ?,
           lease_token = NULL, lease_expires_at = NULL, last_error_code = 'job_expired'
       WHERE id IN (
         SELECT id FROM screenshot_jobs
         WHERE status IN ('pending_dispatch', 'queued', 'running', 'retry_wait')
           AND created_at <= ?
         ORDER BY created_at, id LIMIT ?
       )
       RETURNING id, link_id, generation_id`,
    )
    .bind(now, now, now - jobLifetimeSeconds, limit)
    .all<{ id: string; link_id: string; generation_id: string }>();
  if (result.results.length > 0) {
    const statements = result.results.flatMap(
      ({ id, link_id, generation_id }) => [
        db
          .prepare(
            `UPDATE screenshot_attempts SET status = 'unknown_charge', finished_at = ?
           WHERE job_id = ? AND status = 'reserved'`,
          )
          .bind(now, id),
        db
          .prepare(
            `UPDATE link_screenshots SET status = 'failed', current_job_id = NULL,
             updated_at = ?, last_error_code = 'job_expired'
           WHERE link_id = ? AND generation_id = ? AND current_job_id = ?`,
          )
          .bind(now, link_id, generation_id, id),
      ],
    );
    await db.batch(statements);
  }
  return result.results.length;
}

async function cancelStaleJobs(
  db: D1Database,
  epoch: string,
  now: number,
  limit: number,
) {
  const result = await db
    .prepare(
      `UPDATE screenshot_jobs
       SET status = 'cancelled', completed_at = ?, updated_at = ?,
           lease_token = NULL, lease_expires_at = NULL, last_error_code = 'settings_changed'
       WHERE id IN (
         SELECT id FROM screenshot_jobs
         WHERE status IN ('pending_dispatch', 'queued', 'running', 'retry_wait')
           AND settings_epoch <> ?
         ORDER BY created_at, id LIMIT ?
       )
       AND EXISTS (
         SELECT 1 FROM app_settings WHERE key = 'screenshots'
           AND json_extract(json_value, '$.enabled') = 1
           AND json_extract(json_value, '$.epoch') = ?
       ) RETURNING id, link_id`,
    )
    .bind(now, now, epoch, limit, epoch)
    .all<{ id: string; link_id: string }>();
  if (result.results.length > 0) {
    await db.batch(
      result.results.map(({ id, link_id }) =>
        db
          .prepare(
            `UPDATE link_screenshots SET status = 'blocked', current_job_id = NULL,
               updated_at = ?, last_error_code = 'settings_changed'
             WHERE link_id = ? AND current_job_id = ?
               AND EXISTS (
                 SELECT 1 FROM app_settings WHERE key = 'screenshots'
                   AND json_extract(json_value, '$.enabled') = 1
                   AND json_extract(json_value, '$.epoch') = ?
               )`,
          )
          .bind(now, link_id, id, epoch),
      ),
    );
  }
  return result.results.length;
}

async function stopDisabledJobs(
  db: D1Database,
  epoch: string,
  purgeToken: string | null,
  now: number,
  limit: number,
) {
  const result = await db
    .prepare(
      `UPDATE screenshot_jobs
       SET status = 'cancelled', completed_at = ?, updated_at = ?,
           lease_token = NULL, lease_expires_at = NULL, last_error_code = 'disabled'
       WHERE id IN (
         SELECT id FROM screenshot_jobs
         WHERE status IN ('pending_dispatch', 'queued', 'running', 'retry_wait')
           AND settings_epoch <> ?
         ORDER BY created_at, id LIMIT ?
       )
       AND EXISTS (
         SELECT 1 FROM app_settings WHERE key = 'screenshots'
           AND json_extract(json_value, '$.enabled') = 0
           AND json_extract(json_value, '$.epoch') = ?
           AND json_extract(json_value, '$.purgeToken') IS ?
       ) RETURNING id, link_id`,
    )
    .bind(now, now, epoch, limit, epoch, purgeToken)
    .all<{ id: string; link_id: string }>();
  if (result.results.length > 0) {
    await db.batch(
      result.results.map(({ id, link_id }) =>
        db
          .prepare(
            `UPDATE link_screenshots SET status = 'blocked', current_job_id = NULL,
               updated_at = ?, last_error_code = 'disabled'
             WHERE link_id = ? AND current_job_id = ?
               AND EXISTS (
                 SELECT 1 FROM app_settings WHERE key = 'screenshots'
                   AND json_extract(json_value, '$.enabled') = 0
                   AND json_extract(json_value, '$.epoch') = ?
                   AND json_extract(json_value, '$.purgeToken') IS ?
               )`,
          )
          .bind(now, link_id, id, epoch, purgeToken),
      ),
    );
  }
  return result.results.length;
}

async function recoverJobs(
  env: ScreenshotEnv,
  epoch: string,
  now: number,
  limit: number,
) {
  if (!env.SCREENSHOT_QUEUE || limit <= 0) return 0;
  const result = await env.DB.prepare(
    `SELECT id FROM screenshot_jobs
       WHERE settings_epoch = ? AND created_at > ?
         AND attempt_count < 3
         AND ((status IN ('pending_dispatch', 'retry_wait') AND available_at <= ?)
           OR (status = 'queued' AND queued_at <= ?)
           OR (status = 'running' AND lease_expires_at <= ?))
       ORDER BY available_at, created_at, id LIMIT ?`,
  )
    .bind(
      epoch,
      now - jobLifetimeSeconds,
      now,
      now - staleQueueSeconds,
      now,
      limit,
    )
    .all<Pick<JobRow, 'id'>>();
  let dispatched = 0;
  for (const { id } of result.results) {
    try {
      if (await dispatchScreenshotJob(env, id, now)) dispatched += 1;
    } catch {
      // The pending job remains durable for the next scheduled recovery pass.
    }
  }
  return dispatched;
}

async function failExhaustedJobs(db: D1Database, now: number, limit: number) {
  const jobs = await db
    .prepare(
      `UPDATE screenshot_jobs
       SET status = 'failed', completed_at = ?, updated_at = ?,
           lease_token = NULL, lease_expires_at = NULL, last_error_code = 'attempt_limit'
       WHERE id IN (
         SELECT id FROM screenshot_jobs
         WHERE status IN ('pending_dispatch', 'queued', 'retry_wait', 'running')
           AND attempt_count >= 3
           AND (status <> 'running' OR lease_expires_at <= ?)
         ORDER BY created_at, id LIMIT ?
       )
       RETURNING id, link_id, generation_id`,
    )
    .bind(now, now, now, limit)
    .all<{ id: string; link_id: string; generation_id: string }>();
  if (jobs.results.length > 0) {
    const statements = jobs.results.flatMap(
      ({ id, link_id, generation_id }) => [
        db
          .prepare(
            `UPDATE screenshot_attempts SET status = 'unknown_charge', finished_at = ?
             WHERE job_id = ? AND status = 'reserved'`,
          )
          .bind(now, id),
        db
          .prepare(
            `UPDATE link_screenshots SET status = 'failed', current_job_id = NULL,
               updated_at = ?, last_error_code = 'attempt_limit'
             WHERE link_id = ? AND generation_id = ? AND current_job_id = ?`,
          )
          .bind(now, link_id, generation_id, id),
      ],
    );
    await db.batch(statements);
  }
  return jobs.results.length;
}

async function purgePointers(
  db: D1Database,
  epoch: string,
  purgeToken: string,
  limit: number,
) {
  const result = await db
    .prepare(
      `DELETE FROM link_screenshots
       WHERE link_id IN (
         SELECT link_id FROM link_screenshots ORDER BY updated_at, link_id LIMIT ?
       )
       AND EXISTS (
         SELECT 1 FROM app_settings WHERE key = 'screenshots'
           AND json_extract(json_value, '$.enabled') = 0
           AND json_extract(json_value, '$.epoch') = ?
           AND json_extract(json_value, '$.purgeToken') = ?
       )`,
    )
    .bind(limit, epoch, purgeToken)
    .run();
  return result.meta.changes;
}

async function processCleanupTasks(env: ScreenshotEnv, now: number) {
  if (!env.SCREENSHOTS) return { deleteCalls: 0, deleted: 0, successful: true };
  const tasks = await env.DB.prepare(
    `SELECT id, object_key, attempt_count FROM screenshot_cleanup
       WHERE available_at <= ? ORDER BY available_at, id LIMIT ?`,
  )
    .bind(now, r2DeleteBudget)
    .all<CleanupRow>();
  let deleteCalls = 0;
  let deleted = 0;
  let successful = true;
  if (!tasks.results.length) return { deleteCalls, deleted, successful };
  const referenced = await env.DB.prepare(
    `SELECT object_key FROM link_screenshots
       WHERE object_key IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(tasks.results.map(({ object_key }) => object_key)))
    .all<{ object_key: string }>();
  const referenceSet = new Set(
    referenced.results.map(({ object_key }) => object_key),
  );
  const removeIds: number[] = [];
  const failures: Array<{ id: number; attempts: number }> = [];
  for (const task of tasks.results) {
    if (
      !objectKeyPattern.test(task.object_key) ||
      referenceSet.has(task.object_key)
    ) {
      removeIds.push(task.id);
      continue;
    }
    try {
      deleteCalls += 1;
      await env.SCREENSHOTS.delete(task.object_key);
      deleted += 1;
      removeIds.push(task.id);
    } catch {
      successful = false;
      const attempts = task.attempt_count + 1;
      failures.push({ id: task.id, attempts });
    }
  }
  const statements = removeIds.map((id) =>
    env.DB.prepare('DELETE FROM screenshot_cleanup WHERE id = ?').bind(id),
  );
  statements.push(
    ...failures.map(({ id, attempts }) => {
      const retrySeconds = Math.min(3600, 30 * 2 ** Math.min(attempts, 7));
      return env.DB.prepare(
        `UPDATE screenshot_cleanup SET attempt_count = ?, available_at = ?,
             last_error_code = 'storage_delete_failed' WHERE id = ?`,
      ).bind(attempts, now + retrySeconds, id);
    }),
  );
  if (statements.length) await env.DB.batch(statements);
  return { deleteCalls, deleted, successful };
}

function parseObjectKey(key: string) {
  if (!objectKeyPattern.test(key)) return null;
  const [, linkId, generationId] =
    key.match(/^screenshots\/v1\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//) ?? [];
  return linkId && generationId ? { linkId, generationId } : null;
}

async function removeExpiredPointers(db: D1Database, now: number) {
  const links = await db
    .prepare(
      `SELECT screenshots.link_id FROM link_screenshots screenshots
       JOIN links ON links.id = screenshots.link_id
       JOIN domains ON domains.id = links.domain_id
       WHERE links.protection_mode <> 'none' OR links.is_active <> 1
         OR links.deleted_at IS NOT NULL
         OR domains.is_active <> 1
         OR domains.connection_status <> 'active'
         OR domains.backup_archived_at IS NOT NULL
         OR (links.starts_at IS NOT NULL AND links.starts_at > ?)
         OR (links.expires_at IS NOT NULL AND links.expires_at <= ?)
       ORDER BY screenshots.updated_at, screenshots.link_id LIMIT ?`,
    )
    .bind(now, now, pointerBatchSize)
    .all<{ link_id: string }>();
  if (!links.results.length) return 0;
  const invalidNow = `EXISTS (
    SELECT 1 FROM links l JOIN domains d ON d.id = l.domain_id
    WHERE l.id = ? AND (
      l.protection_mode <> 'none' OR l.is_active <> 1 OR l.deleted_at IS NOT NULL
      OR d.is_active <> 1 OR d.connection_status <> 'active'
      OR d.backup_archived_at IS NOT NULL
      OR (l.starts_at IS NOT NULL AND l.starts_at > ?)
      OR (l.expires_at IS NOT NULL AND l.expires_at <= ?)
    )
  )`;
  const statements = links.results.flatMap(({ link_id }) => [
    db
      .prepare(
        `UPDATE screenshot_jobs SET status = 'cancelled', completed_at = ?, updated_at = ?,
           lease_token = NULL, lease_expires_at = NULL, last_error_code = 'inactive_link'
         WHERE link_id = ? AND status IN ('pending_dispatch', 'queued', 'running', 'retry_wait')
           AND ${invalidNow}`,
      )
      .bind(now, now, link_id, link_id, now, now),
    db
      .prepare(
        `DELETE FROM link_screenshots WHERE link_id = ? AND ${invalidNow}`,
      )
      .bind(link_id, link_id, now, now),
  ]);
  await db.batch(statements);
  return links.results.length;
}

async function sweepOrphanObjects(
  env: ScreenshotEnv,
  now: number,
  limit: number,
) {
  if (!env.SCREENSHOTS)
    return {
      deleteCalls: 0,
      deleted: 0,
      successful: true,
      cursor: null as string | null,
    };
  const runtime = await readRuntime(env.DB);
  if (limit <= 0)
    return {
      deleteCalls: 0,
      deleted: 0,
      successful: true,
      cursor: runtime.state.orphanCursor,
    };
  let page: R2Objects;
  try {
    page = await env.SCREENSHOTS.list({
      prefix: screenshotPrefix,
      cursor: runtime.state.orphanCursor ?? undefined,
      limit,
    });
  } catch {
    return {
      deleteCalls: 0,
      deleted: 0,
      successful: false,
      cursor: runtime.state.orphanCursor,
    };
  }
  let deleted = 0;
  let deleteCalls = 0;
  let successful = true;
  const oldest = now - cleanupGraceSeconds;
  const candidates = (page.objects as ListedObject[])
    .filter(
      (object) =>
        Math.floor(object.uploaded.getTime() / 1000) <= oldest &&
        parseObjectKey(object.key) !== null,
    )
    .map((object) => ({ object, target: parseObjectKey(object.key)! }));
  const pointerKeys = new Set<string>();
  const liveTargets = new Set<string>();
  if (candidates.length) {
    const candidateKeys = JSON.stringify(
      candidates.map(({ object }) => object.key),
    );
    const pointerResult = await env.DB.prepare(
      `SELECT object_key FROM link_screenshots
       WHERE object_key IN (SELECT value FROM json_each(?))`,
    )
      .bind(candidateKeys)
      .all<{ object_key: string }>();
    for (const { object_key } of pointerResult.results)
      pointerKeys.add(object_key);

    const leaseResult = await env.DB.prepare(
      `SELECT DISTINCT jobs.link_id, jobs.generation_id FROM screenshot_jobs jobs
       JOIN json_each(?) candidate
         ON jobs.link_id = json_extract(candidate.value, '$.linkId')
         AND jobs.generation_id = json_extract(candidate.value, '$.generationId')
       WHERE jobs.status = 'running' AND jobs.lease_expires_at > ?`,
    )
      .bind(JSON.stringify(candidates.map(({ target }) => target)), now)
      .all<{ link_id: string; generation_id: string }>();
    for (const target of leaseResult.results)
      liveTargets.add(`${target.link_id}/${target.generation_id}`);
  }
  for (const { object, target } of candidates) {
    if (
      pointerKeys.has(object.key) ||
      liveTargets.has(`${target.linkId}/${target.generationId}`)
    )
      continue;
    try {
      deleteCalls += 1;
      await env.SCREENSHOTS.delete(object.key);
      deleted += 1;
    } catch {
      successful = false;
    }
  }
  return {
    deleteCalls,
    deleted,
    successful,
    cursor: page.truncated ? page.cursor : null,
  };
}

async function finishPurge(db: D1Database, token: string) {
  const [pointers, cleanup, jobs] = await Promise.all([
    db.prepare('SELECT 1 FROM link_screenshots LIMIT 1').first(),
    db.prepare('SELECT 1 FROM screenshot_cleanup LIMIT 1').first(),
    db
      .prepare(
        `SELECT 1 FROM screenshot_jobs
         WHERE status IN ('pending_dispatch', 'queued', 'running', 'retry_wait') LIMIT 1`,
      )
      .first(),
  ]);
  if (pointers || cleanup || jobs) return false;
  const settings = await db
    .prepare("SELECT json_value FROM app_settings WHERE key = 'screenshots'")
    .first<{ json_value: string }>();
  if (!settings) return false;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(settings.json_value) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (value.purgeToken !== token) return false;
  value.purgeToken = null;
  const result = await db
    .prepare(
      `UPDATE app_settings SET json_value = ?, updated_at = unixepoch()
       WHERE key = 'screenshots' AND json_value = ?`,
    )
    .bind(JSON.stringify(value), settings.json_value)
    .run();
  return result.meta.changes === 1;
}

async function reconcileTerminalPointers(db: D1Database, now: number) {
  await db
    .prepare(
      `UPDATE link_screenshots
       SET status = CASE
             WHEN (SELECT status FROM screenshot_jobs WHERE id = current_job_id) = 'failed'
               THEN 'failed'
             ELSE 'blocked'
           END,
           last_error_code = (SELECT last_error_code FROM screenshot_jobs WHERE id = current_job_id),
           current_job_id = NULL, updated_at = ?
       WHERE link_id IN (
         SELECT screenshots.link_id FROM link_screenshots screenshots
         JOIN screenshot_jobs jobs ON jobs.id = screenshots.current_job_id
         WHERE jobs.status IN ('failed', 'cancelled')
         ORDER BY screenshots.updated_at, screenshots.link_id LIMIT ?
       )`,
    )
    .bind(now, recoveryBatchSize)
    .run();
}

async function settleAbandonedAttempts(db: D1Database, now: number) {
  await db
    .prepare(
      `UPDATE screenshot_attempts SET status = 'unknown_charge', finished_at = ?
       WHERE id IN (
         SELECT attempts.id FROM screenshot_attempts attempts
         LEFT JOIN screenshot_jobs jobs ON jobs.id = attempts.job_id
         WHERE attempts.status = 'reserved'
           AND (jobs.id IS NULL OR jobs.status IN ('succeeded', 'failed', 'cancelled'))
         ORDER BY attempts.started_at, attempts.id LIMIT ?
       )`,
    )
    .bind(now, pointerBatchSize)
    .run();
}

async function retainHistory(db: D1Database, now: number) {
  await db
    .prepare(
      `DELETE FROM screenshot_jobs WHERE id IN (
         SELECT id FROM screenshot_jobs
         WHERE status IN ('succeeded', 'failed', 'cancelled')
           AND completed_at < ? ORDER BY completed_at, id LIMIT ?
       )`,
    )
    .bind(now - 30 * 24 * 60 * 60, 100)
    .run();
  await db
    .prepare(
      `DELETE FROM screenshot_attempts WHERE id IN (
         SELECT id FROM screenshot_attempts WHERE started_at < ? ORDER BY started_at, id LIMIT ?
       )`,
    )
    .bind(now - 365 * 24 * 60 * 60, 500)
    .run();
  const current = new Date(now * 1000);
  const cutoff = new Date(
    Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 11, 1),
  );
  const cutoffMonth = cutoff.toISOString().slice(0, 7);
  await db
    .prepare(
      `DELETE FROM screenshot_usage WHERE (period_kind, bucket) IN (
         SELECT period_kind, bucket FROM screenshot_usage
         WHERE bucket < ? ORDER BY bucket LIMIT ?
       )`,
    )
    .bind(cutoffMonth, 500)
    .run();
}

export async function maintainScreenshots(env: ScreenshotEnv, now: number) {
  // Optional bindings gate all D1 work in the standard Free profile.
  if (!env.SCREENSHOTS) return;
  const lease = await claimMaintenance(env.DB, now);
  if (!lease) return;
  const leaseToken = lease.leaseToken;
  if (!leaseToken) return;
  let dispatched = 0;
  let objectsDeleted = 0;
  let cleanupHealthy = true;
  let successful = false;
  try {
    const settings = await getScreenshotSettings(env.DB);
    const expired = await failExpiredJobs(env.DB, now, recoveryBatchSize);
    let remaining = Math.max(0, recoveryBatchSize - expired);
    if (settings.purgeToken) {
      await stopDisabledJobs(
        env.DB,
        settings.epoch,
        settings.purgeToken,
        now,
        remaining,
      );
      await purgePointers(
        env.DB,
        settings.epoch,
        settings.purgeToken,
        pointerBatchSize,
      );
    } else if (!settings.enabled) {
      await stopDisabledJobs(env.DB, settings.epoch, null, now, remaining);
    } else {
      const cancelled = await cancelStaleJobs(
        env.DB,
        settings.epoch,
        now,
        remaining,
      );
      remaining = Math.max(0, remaining - cancelled);
      const failed = await failExhaustedJobs(env.DB, now, remaining);
      remaining = Math.max(0, remaining - failed);
      dispatched = await recoverJobs(env, settings.epoch, now, remaining);
      await removeExpiredPointers(env.DB, now);
    }

    await reconcileTerminalPointers(env.DB, now);
    await settleAbandonedAttempts(env.DB, now);
    const cleanup = await processCleanupTasks(env, now);
    objectsDeleted = cleanup.deleted;
    const sweep = await sweepOrphanObjects(
      env,
      now,
      Math.max(0, r2DeleteBudget - cleanup.deleteCalls),
    );
    objectsDeleted += sweep.deleted;
    cleanupHealthy = cleanup.successful && sweep.successful;
    const progress = await readRuntime(env.DB);
    if (progress.state.leaseToken === leaseToken) {
      await saveRuntime(env.DB, progress.raw, {
        ...progress.state,
        orphanCursor: sweep.cursor,
      });
    }
    await retainHistory(env.DB, now);
    if (settings.purgeToken) await finishPurge(env.DB, settings.purgeToken);
    successful = cleanupHealthy;
  } finally {
    await releaseMaintenance(env.DB, leaseToken, now, successful);
  }
  return { dispatched, objectsDeleted, cleanupHealthy };
}
