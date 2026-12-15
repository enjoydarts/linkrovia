import { uuidV7 } from '../auth/crypto';
import {
  screenshotReadiness,
  screenshotProvider,
  type ScreenshotEnv,
  type ScreenshotProvider,
} from './config';
import { ScreenshotCaptureError, readScreenshotImage } from './image';
import { getScreenshotSettings } from './settings';
import {
  getScreenshotOwnHosts,
  getScreenshotTargetLink,
  screenshotTarget,
  screenshotTargetHash,
} from './target';

type JobReason = 'manual' | 'create' | 'destination_changed';
type JobRow = {
  id: string;
  link_id: string;
  generation_id: string;
  target_hash: string;
  reason: JobReason;
  status: string;
  settings_epoch: string;
  attempt_count: number;
  available_at: number;
  lease_token: string | null;
  lease_expires_at?: number | null;
  queued_at?: number | null;
};

const ATTEMPT_RESERVATION_SECONDS = 30;
const LEASE_SECONDS = 120;
const RETRY_DELAYS = [60, 300] as const;

function utcBuckets(now: number) {
  const date = new Date(now * 1000);
  return {
    day: date.toISOString().slice(0, 10),
    month: date.toISOString().slice(0, 7),
  };
}

function quotaRetryAt(
  settings: Awaited<ReturnType<typeof getScreenshotSettings>>,
  now: number,
  dailyAttempts: number,
  monthlyAttempts: number,
) {
  const date = new Date(now * 1000);
  if (monthlyAttempts >= settings.monthlyLimit)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
  if (dailyAttempts >= settings.dailyLimit)
    return (
      Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate() + 1,
      ) / 1000
    );
  return undefined;
}

async function targetFor(
  env: ScreenshotEnv,
  linkId: string,
  now: number,
  requestHost?: string,
): Promise<
  | { error: string }
  | {
      link: NonNullable<Awaited<ReturnType<typeof getScreenshotTargetLink>>>;
      target: { url: URL };
    }
> {
  const link = await getScreenshotTargetLink(env.DB, linkId);
  if (!link) return { error: 'link_not_found' } as const;
  const ownHosts = await getScreenshotOwnHosts(env.DB, requestHost);
  const target = screenshotTarget(link, now, ownHosts);
  return target.error !== undefined
    ? { error: target.error }
    : { link, target };
}

export async function enqueueScreenshot(
  env: ScreenshotEnv,
  linkId: string,
  reason: JobReason,
  options: {
    provider?: ScreenshotProvider;
    requestHost?: string;
    now?: number;
    expectedDestination?: string;
  } = {},
): Promise<{ jobId: string } | { error: string; retryAt?: number }> {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const settings = await getScreenshotSettings(env.DB);
  if (!settings.enabled || (reason !== 'manual' && !settings.autoCapture))
    return { error: 'feature_disabled' };
  const provider = options.provider ?? screenshotProvider(env);
  if (!provider) return { error: screenshotReadiness(env).state };
  if (!env.SCREENSHOT_QUEUE || !env.SCREENSHOTS)
    return { error: 'not_configured' };

  const current = await targetFor(env, linkId, now, options.requestHost);
  if ('error' in current)
    return {
      error: current.error === 'link_not_found' ? 'not_found' : current.error,
    };
  if (
    options.expectedDestination !== undefined &&
    current.link.destination_url !== options.expectedDestination
  )
    return { error: 'destination_changed' };
  const targetHash = await screenshotTargetHash(current.target.url);
  const existing = await env.DB.prepare(
    `SELECT id, status, reason, available_at, generation_id, target_hash, settings_epoch FROM screenshot_jobs
     WHERE link_id = ? AND status IN ('pending_dispatch', 'queued', 'running', 'retry_wait') LIMIT 1`,
  )
    .bind(linkId)
    .first<{
      id: string;
      status: string;
      reason: string;
      available_at: number;
      generation_id: string;
      target_hash: string;
      settings_epoch: string;
    }>();
  if (existing) {
    if (existing.settings_epoch !== settings.epoch) {
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE screenshot_jobs SET status = 'cancelled', completed_at = ?, updated_at = ?,
           lease_token = NULL, lease_expires_at = NULL WHERE id = ? AND settings_epoch <> ?
           AND status IN ('pending_dispatch','queued','running','retry_wait')`,
        ).bind(now, now, existing.id, settings.epoch),
        env.DB.prepare(
          `UPDATE link_screenshots SET status = CASE WHEN object_key IS NULL THEN 'idle' ELSE 'ready' END,
           current_job_id = NULL, updated_at = ?, last_error_code = NULL
           WHERE link_id = ? AND current_job_id = ? AND changes() = 1`,
        ).bind(now, linkId, existing.id),
      ]);
    } else if (existing.target_hash === targetHash)
      return { jobId: existing.id };
    else return { error: 'state_changed' };
  }
  if (reason === 'manual') {
    const previous = await env.DB.prepare(
      `SELECT created_at FROM screenshot_jobs WHERE link_id = ? AND reason = 'manual' AND target_hash = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
      .bind(linkId, targetHash)
      .first<{ created_at: number }>();
    if (previous && now - previous.created_at < 60) {
      return { error: 'cooldown', retryAt: previous.created_at + 60 };
    }
  }

  const buckets = utcBuckets(now);
  const [daily, monthly] = await Promise.all([
    env.DB.prepare(
      "SELECT attempts FROM screenshot_usage WHERE period_kind = 'day' AND bucket = ?",
    )
      .bind(buckets.day)
      .first<{ attempts: number }>(),
    env.DB.prepare(
      "SELECT attempts FROM screenshot_usage WHERE period_kind = 'month' AND bucket = ?",
    )
      .bind(buckets.month)
      .first<{ attempts: number }>(),
  ]);
  const retryAt = quotaRetryAt(
    settings,
    now,
    daily?.attempts ?? 0,
    monthly?.attempts ?? 0,
  );
  if (retryAt !== undefined) return { error: 'quota_exceeded', retryAt };

  const jobId = uuidV7();
  const generationId = uuidV7();
  const [created] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO screenshot_jobs
       (id, link_id, generation_id, target_hash, reason, status, settings_epoch, available_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, 'pending_dispatch', ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM links WHERE id = ? AND destination_url = ? AND protection_mode = 'none'
           AND is_active = 1 AND deleted_at IS NULL
           AND (starts_at IS NULL OR starts_at <= ?)
           AND (expires_at IS NULL OR expires_at > ?)
           AND EXISTS (SELECT 1 FROM domains d WHERE d.id = links.domain_id AND d.is_active = 1
             AND d.connection_status = 'active' AND d.backup_archived_at IS NULL)
       )
       AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'screenshots'
         AND json_extract(json_value, '$.enabled') = 1
         AND json_extract(json_value, '$.epoch') = ?
         AND (? = 'manual' OR json_extract(json_value, '$.autoCapture') = 1)
         AND json_extract(json_value, '$.purgeToken') IS NULL)
       AND (? <> 'manual' OR NOT EXISTS (SELECT 1 FROM screenshot_jobs recent
         WHERE recent.link_id = ? AND recent.target_hash = ? AND recent.reason = 'manual'
         AND recent.created_at > ?))
       ON CONFLICT DO NOTHING`,
    ).bind(
      jobId,
      linkId,
      generationId,
      targetHash,
      reason,
      settings.epoch,
      now,
      now,
      now,
      linkId,
      current.link.destination_url,
      now,
      now,
      settings.epoch,
      reason,
      reason,
      linkId,
      targetHash,
      now - 60,
    ),
    env.DB.prepare(
      `INSERT INTO link_screenshots (link_id, generation_id, target_hash, status, current_job_id, updated_at)
       SELECT ?, ?, ?, 'queued', ?, ? WHERE changes() = 1
       ON CONFLICT(link_id) DO UPDATE SET generation_id = excluded.generation_id,
         target_hash = excluded.target_hash, status = 'queued', current_job_id = excluded.current_job_id,
         object_key = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.object_key ELSE NULL END,
         object_etag = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.object_etag ELSE NULL END,
         content_type = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.content_type ELSE NULL END,
         size_bytes = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.size_bytes ELSE NULL END,
         width = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.width ELSE NULL END,
         height = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.height ELSE NULL END,
         captured_at = CASE WHEN link_screenshots.target_hash = excluded.target_hash THEN link_screenshots.captured_at ELSE NULL END,
         updated_at = excluded.updated_at,
         last_error_code = NULL, next_retry_at = NULL`,
    ).bind(linkId, generationId, targetHash, jobId, now),
  ]);
  if (created.meta.changes !== 1) {
    const active = await env.DB.prepare(
      `SELECT id FROM screenshot_jobs WHERE link_id = ?
       AND status IN ('pending_dispatch', 'queued', 'running', 'retry_wait') LIMIT 1`,
    )
      .bind(linkId)
      .first<{ id: string }>();
    if (active) return { jobId: active.id };
    if (reason === 'manual') {
      const recent = await env.DB.prepare(
        `SELECT created_at FROM screenshot_jobs WHERE link_id = ? AND target_hash = ?
         AND reason = 'manual' AND created_at > ? ORDER BY created_at DESC LIMIT 1`,
      )
        .bind(linkId, targetHash, now - 60)
        .first<{ created_at: number }>();
      if (recent) return { error: 'cooldown', retryAt: recent.created_at + 60 };
    }
    return { error: 'state_changed' };
  }
  await dispatchScreenshotJob(env, jobId, now);
  return { jobId };
}

export async function dispatchScreenshotJob(
  env: ScreenshotEnv,
  jobId: string,
  now = Math.floor(Date.now() / 1000),
) {
  if (!env.SCREENSHOT_QUEUE) return false;
  const job = await env.DB.prepare(
    `SELECT id, link_id, generation_id, target_hash, reason, status, settings_epoch,
      attempt_count, available_at, lease_token, lease_expires_at, queued_at FROM screenshot_jobs WHERE id = ?`,
  )
    .bind(jobId)
    .first<JobRow>();
  if (!job || job.available_at > now) return false;
  const staleQueued =
    job.status === 'queued' && (job.queued_at ?? now) <= now - 30;
  const staleRunning =
    job.status === 'running' && (job.lease_expires_at ?? now) <= now;
  if (
    !['pending_dispatch', 'retry_wait'].includes(job.status) &&
    !staleQueued &&
    !staleRunning
  )
    return false;
  const settings = await getScreenshotSettings(env.DB);
  if (!settings.enabled || settings.epoch !== job.settings_epoch) {
    await cancelJob(env, job, now);
    return false;
  }
  if (!staleQueued && !staleRunning) {
    const [sent] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE screenshot_jobs SET status = 'queued', queued_at = ?, updated_at = ?
         WHERE id = ? AND status = ? AND available_at <= ? AND settings_epoch = ?`,
      ).bind(now, now, jobId, job.status, now, settings.epoch),
    ]);
    if (sent.meta.changes !== 1) return false;
  }
  try {
    await env.SCREENSHOT_QUEUE.send({ jobId });
    return true;
  } catch {
    if (staleQueued) {
      await env.DB.prepare(
        `UPDATE screenshot_jobs SET queued_at = ?, updated_at = ?, last_error_code = 'queue_unavailable'
         WHERE id = ? AND status = 'queued' AND queued_at = ?`,
      )
        .bind(now, now, jobId, job.queued_at)
        .run();
    } else if (staleRunning) {
      await env.DB.prepare(
        `UPDATE screenshot_jobs SET status = 'retry_wait', available_at = ?, updated_at = ?,
         lease_token = NULL, lease_expires_at = NULL, last_error_code = 'queue_unavailable'
         WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at <= ?`,
      )
        .bind(now + 30, now, jobId, job.lease_token, now)
        .run();
    } else {
      await env.DB.prepare(
        `UPDATE screenshot_jobs SET status = 'pending_dispatch', queued_at = NULL,
         available_at = ?, updated_at = ?, last_error_code = 'queue_unavailable'
         WHERE id = ? AND status = 'queued' AND queued_at = ?`,
      )
        .bind(now + 30, now, jobId, now)
        .run();
    }
    return false;
  }
}

async function cancelJob(env: ScreenshotEnv, job: JobRow, now: number) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE screenshot_jobs SET status = 'cancelled', completed_at = ?, updated_at = ?,
       lease_token = NULL, lease_expires_at = NULL WHERE id = ? AND settings_epoch = ?
       AND status IN ('pending_dispatch','queued','retry_wait','running')`,
    ).bind(now, now, job.id, job.settings_epoch),
    env.DB.prepare(
      `UPDATE link_screenshots SET status = 'blocked', current_job_id = NULL,
       updated_at = ?, last_error_code = 'feature_disabled'
       WHERE link_id = ? AND current_job_id = ? AND changes() = 1`,
    ).bind(now, job.link_id, job.id),
    env.DB.prepare(
      `UPDATE screenshot_attempts SET status = 'unknown_charge', finished_at = ?,
       elapsed_seconds = MAX(0, ? - started_at)
       WHERE id = ? AND status = 'reserved' AND EXISTS (
         SELECT 1 FROM screenshot_jobs j WHERE j.id = ? AND j.status = 'cancelled'
           AND j.settings_epoch = ? AND NOT EXISTS (SELECT 1 FROM app_settings s
             WHERE s.key = 'screenshots' AND json_extract(s.json_value, '$.enabled') = 1
               AND json_extract(s.json_value, '$.epoch') = j.settings_epoch))`,
    ).bind(now, now, job.lease_token, job.id, job.settings_epoch),
  ]);
}

async function fenceStaleLease(
  env: ScreenshotEnv,
  job: JobRow,
  leaseToken: string,
  destination: string,
  now: number,
) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE screenshot_jobs SET status = 'cancelled', completed_at = ?, updated_at = ?,
       last_error_code = 'stale_result', lease_token = NULL, lease_expires_at = NULL
       WHERE id = ? AND status = 'running' AND lease_token = ? AND (
         lease_expires_at <= ? OR NOT EXISTS (SELECT 1 FROM app_settings s
           WHERE s.key = 'screenshots' AND json_extract(s.json_value, '$.enabled') = 1
             AND json_extract(s.json_value, '$.epoch') = screenshot_jobs.settings_epoch
             AND json_extract(s.json_value, '$.purgeToken') IS NULL)
         OR NOT EXISTS (SELECT 1 FROM links l WHERE l.id = screenshot_jobs.link_id
           AND l.destination_url = ? AND l.protection_mode = 'none' AND l.is_active = 1
           AND l.deleted_at IS NULL AND (l.starts_at IS NULL OR l.starts_at <= ?)
           AND (l.expires_at IS NULL OR l.expires_at > ?)
           AND EXISTS (SELECT 1 FROM domains d WHERE d.id = l.domain_id AND d.is_active = 1
             AND d.connection_status = 'active' AND d.backup_archived_at IS NULL)))`,
    ).bind(now, now, job.id, leaseToken, now, destination, now, now),
    env.DB.prepare(
      `UPDATE link_screenshots SET status = CASE WHEN object_key IS NULL THEN 'blocked' ELSE 'ready' END,
       current_job_id = NULL, last_error_code = 'stale_result', updated_at = ?
       WHERE link_id = ? AND current_job_id = ? AND generation_id = ? AND changes() = 1`,
    ).bind(now, job.link_id, job.id, job.generation_id),
  ]);
}

export async function consumeScreenshotJob(
  env: ScreenshotEnv,
  jobId: string,
  provider: ScreenshotProvider | undefined,
  overrideNow?: number,
) {
  const now = overrideNow ?? Math.floor(Date.now() / 1000);
  const operationNow = () => overrideNow ?? Math.floor(Date.now() / 1000);
  const job = await env.DB.prepare(
    `SELECT id, link_id, generation_id, target_hash, reason, status, settings_epoch,
      attempt_count, available_at, lease_token FROM screenshot_jobs WHERE id = ?`,
  )
    .bind(jobId)
    .first<JobRow>();
  if (!job) return { state: 'ignored' } as const;
  if (job.status === 'succeeded') return { state: 'duplicate' } as const;
  if (!['queued', 'retry_wait', 'running'].includes(job.status))
    return { state: 'ignored' } as const;
  if (job.status === 'retry_wait' && job.available_at > now)
    return { state: 'deferred', retryAt: job.available_at } as const;
  const settings = await getScreenshotSettings(env.DB);
  if (!settings.enabled || settings.epoch !== job.settings_epoch) {
    await cancelJob(env, job, now);
    return { state: 'cancelled' } as const;
  }
  if (job.status === 'running') {
    const lease = await env.DB.prepare(
      `SELECT lease_expires_at FROM screenshot_jobs WHERE id = ?`,
    )
      .bind(jobId)
      .first<{ lease_expires_at: number | null }>();
    if (lease?.lease_expires_at && lease.lease_expires_at > now)
      return { state: 'duplicate' } as const;
  }
  if (!provider || !env.SCREENSHOTS) {
    const [stopped] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE screenshot_jobs SET status = 'failed', completed_at = ?, updated_at = ?,
         last_error_code = 'security_verification_required', lease_token = NULL, lease_expires_at = NULL
         WHERE id = ? AND status = ? AND (status <> 'running' OR lease_expires_at <= ?)`,
      ).bind(now, now, job.id, job.status, now),
      env.DB.prepare(
        `UPDATE link_screenshots SET status = CASE WHEN object_key IS NULL THEN 'blocked' ELSE 'ready' END,
         current_job_id = NULL, last_error_code = 'security_verification_required', updated_at = ?
         WHERE link_id = ? AND current_job_id = ? AND generation_id = ? AND changes() = 1`,
      ).bind(now, job.link_id, job.id, job.generation_id),
      env.DB.prepare(
        `UPDATE screenshot_attempts SET status = 'unknown_charge', finished_at = ?,
         elapsed_seconds = MAX(0, ? - started_at)
         WHERE id = ? AND status = 'reserved' AND EXISTS (
           SELECT 1 FROM screenshot_jobs WHERE id = ? AND status = 'failed'
             AND last_error_code = 'security_verification_required')`,
      ).bind(now, now, job.lease_token, job.id),
    ]);
    return stopped.meta.changes === 1
      ? ({ state: 'blocked', error: 'security_verification_required' } as const)
      : ({ state: 'duplicate' } as const);
  }
  if (job.attempt_count >= 3) return { state: 'ignored' } as const;
  const current = await targetFor(env, job.link_id, now);
  if ('error' in current) {
    await markBlocked(env, job, current.error, now);
    return { state: 'blocked', error: current.error } as const;
  }
  const hash = await screenshotTargetHash(current.target.url);
  if (hash !== job.target_hash) {
    await markBlocked(env, job, 'target_changed', now);
    return { state: 'blocked', error: 'target_changed' } as const;
  }

  const leaseToken = uuidV7();
  const buckets = utcBuckets(now);
  const attemptId = leaseToken;
  const claimResults = await env.DB.batch([
    env.DB.prepare(
      `UPDATE screenshot_jobs SET status = 'running',
       lease_token = ?, lease_expires_at = ?, updated_at = ?
       WHERE id = ? AND settings_epoch = ? AND attempt_count < 3
       AND EXISTS (SELECT 1 FROM app_settings s WHERE s.key = 'screenshots'
         AND json_extract(s.json_value, '$.enabled') = 1
         AND json_extract(s.json_value, '$.epoch') = ?
         AND json_extract(s.json_value, '$.purgeToken') IS NULL)
       AND (status = 'queued' OR (status = 'retry_wait' AND available_at <= ?)
         OR (status = 'running' AND lease_expires_at <= ?))
       AND EXISTS (SELECT 1 FROM link_screenshots WHERE link_id = screenshot_jobs.link_id
         AND current_job_id = screenshot_jobs.id AND generation_id = screenshot_jobs.generation_id
         AND target_hash = screenshot_jobs.target_hash)
       AND EXISTS (SELECT 1 FROM links l WHERE l.id = screenshot_jobs.link_id
         AND l.destination_url = ? AND l.protection_mode = 'none' AND l.is_active = 1
         AND l.deleted_at IS NULL AND (l.starts_at IS NULL OR l.starts_at <= ?)
         AND (l.expires_at IS NULL OR l.expires_at > ?)
         AND EXISTS (SELECT 1 FROM domains d WHERE d.id = l.domain_id AND d.is_active = 1
           AND d.connection_status = 'active' AND d.backup_archived_at IS NULL))`,
    ).bind(
      leaseToken,
      now + LEASE_SECONDS,
      now,
      jobId,
      settings.epoch,
      settings.epoch,
      now,
      now,
      current.link.destination_url,
      now,
      now,
    ),
    env.DB.prepare(
      `UPDATE link_screenshots SET status = 'running', updated_at = ?
       WHERE link_id = ? AND current_job_id = ? AND generation_id = ? AND changes() = 1`,
    ).bind(now, job.link_id, job.id, job.generation_id),
    env.DB.prepare(
      `UPDATE screenshot_attempts SET status = 'unknown_charge', finished_at = ?,
       elapsed_seconds = MAX(0, ? - started_at)
       WHERE id = ? AND status = 'reserved' AND EXISTS
         (SELECT 1 FROM screenshot_jobs WHERE id = ? AND status = 'running' AND lease_token = ?)`,
    ).bind(now, now, job.lease_token, jobId, leaseToken),
    env.DB.prepare(
      `INSERT INTO screenshot_attempts (id, job_id, link_id, generation_id, started_at, reserved_seconds)
       SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM screenshot_jobs
         WHERE id = ? AND status = 'running' AND lease_token = ?)
       AND EXISTS (SELECT 1 FROM app_settings s WHERE s.key = 'screenshots'
         AND json_extract(s.json_value, '$.enabled') = 1
         AND json_extract(s.json_value, '$.epoch') = ?
         AND COALESCE((SELECT attempts FROM screenshot_usage WHERE period_kind = 'day' AND bucket = ?), 0)
           < CAST(json_extract(s.json_value, '$.dailyLimit') AS INTEGER)
         AND COALESCE((SELECT attempts FROM screenshot_usage WHERE period_kind = 'month' AND bucket = ?), 0)
           < CAST(json_extract(s.json_value, '$.monthlyLimit') AS INTEGER))`,
    ).bind(
      attemptId,
      jobId,
      job.link_id,
      job.generation_id,
      now,
      ATTEMPT_RESERVATION_SECONDS,
      jobId,
      leaseToken,
      settings.epoch,
      buckets.day,
      buckets.month,
    ),
    env.DB.prepare(
      `UPDATE screenshot_jobs SET attempt_count = attempt_count + 1, updated_at = ?
       WHERE id = ? AND status = 'running' AND lease_token = ? AND EXISTS
         (SELECT 1 FROM screenshot_attempts WHERE id = ?)`,
    ).bind(now, jobId, leaseToken, attemptId),
  ]);
  const claim = claimResults[0];
  if (claim.meta.changes !== 1) {
    const latest = await env.DB.prepare(
      'SELECT status FROM screenshot_jobs WHERE id = ?',
    )
      .bind(jobId)
      .first<{ status: string }>();
    return latest?.status === 'succeeded' || latest?.status === 'running'
      ? ({ state: 'duplicate' } as const)
      : ({ state: 'unclaimed' } as const);
  }
  // The INSERT is the atomic quota reservation.
  const attempt = await env.DB.prepare(
    'SELECT id FROM screenshot_attempts WHERE id = ?',
  )
    .bind(attemptId)
    .first();
  if (!attempt) {
    const latestSettings = await getScreenshotSettings(env.DB);
    const [dailyAttempts, monthlyAttempts] = await Promise.all([
      readUsage(env.DB, 'day', buckets.day),
      readUsage(env.DB, 'month', buckets.month),
    ]);
    const limitError = dailyLimitHit(latestSettings, dailyAttempts)
      ? 'daily_limit'
      : 'monthly_limit';
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE screenshot_jobs SET status = 'failed', completed_at = ?, updated_at = ?,
         last_error_code = ?, lease_token = NULL, lease_expires_at = NULL
         WHERE id = ? AND status = 'running' AND lease_token = ?`,
      ).bind(now, now, limitError, jobId, leaseToken),
      env.DB.prepare(
        `UPDATE link_screenshots SET status = 'blocked', current_job_id = NULL,
         last_error_code = ?, next_retry_at = NULL, updated_at = ?
         WHERE link_id = ? AND current_job_id = ? AND generation_id = ? AND changes() = 1`,
      ).bind(limitError, now, job.link_id, jobId, job.generation_id),
    ]);
    return {
      state: 'quota',
      error: 'quota_exceeded',
      retryAt: quotaRetryAt(
        latestSettings,
        now,
        dailyAttempts,
        monthlyAttempts,
      ),
    } as const;
  }

  let objectKey: string | undefined;
  try {
    if (!env.SCREENSHOTS)
      throw new ScreenshotCaptureError('storage_unavailable');
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        const failure = new ScreenshotCaptureError('timeout');
        controller.abort(failure);
        reject(failure);
      }, 25_000);
    });
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = await Promise.race([
        provider
          .capture(current.target.url.href, controller.signal)
          .then((response) => readScreenshotImage(response, controller.signal)),
        timeoutPromise,
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
    objectKey = `screenshots/v1/${encodeURIComponent(job.link_id)}/${job.generation_id}/${leaseToken}.jpg`;
    const object = await env.SCREENSHOTS.put(objectKey, bytes, {
      httpMetadata: {
        contentType: 'image/jpeg',
        cacheControl: 'private, no-store',
      },
      onlyIf: new Headers({ 'If-None-Match': '*' }),
    });
    if (!object) throw new ScreenshotCaptureError('object_conflict');
    const completedAt = operationNow();
    const [published] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE link_screenshots SET status = 'ready', current_job_id = NULL, object_key = ?,
         object_etag = ?, content_type = 'image/jpeg', size_bytes = ?, width = 1280, height = 720,
         captured_at = ?, updated_at = ?, last_error_code = NULL, next_retry_at = NULL
         WHERE link_id = ? AND generation_id = ? AND target_hash = ? AND current_job_id = ?
         AND EXISTS (SELECT 1 FROM screenshot_jobs j WHERE j.id = ? AND j.status = 'running'
           AND j.lease_token = ? AND j.settings_epoch = ? AND j.lease_expires_at > ? AND EXISTS
             (SELECT 1 FROM app_settings s WHERE s.key = 'screenshots'
               AND json_extract(s.json_value, '$.enabled') = 1 AND json_extract(s.json_value, '$.epoch') = ?))
       AND EXISTS (SELECT 1 FROM links WHERE id = ? AND destination_url = ? AND protection_mode = 'none'
           AND is_active = 1 AND deleted_at IS NULL AND (starts_at IS NULL OR starts_at <= ?)
           AND (expires_at IS NULL OR expires_at > ?)
           AND EXISTS (SELECT 1 FROM domains d WHERE d.id = links.domain_id AND d.is_active = 1
             AND d.connection_status = 'active' AND d.backup_archived_at IS NULL))`,
      ).bind(
        objectKey,
        object.etag ?? null,
        bytes.byteLength,
        completedAt,
        completedAt,
        job.link_id,
        job.generation_id,
        job.target_hash,
        job.id,
        job.id,
        leaseToken,
        settings.epoch,
        completedAt,
        settings.epoch,
        job.link_id,
        current.link.destination_url,
        completedAt,
        completedAt,
      ),
      env.DB.prepare(
        `UPDATE screenshot_jobs SET status = 'succeeded', completed_at = ?, updated_at = ?,
         lease_token = NULL, lease_expires_at = NULL WHERE id = ? AND status = 'running' AND lease_token = ?
         AND changes() = 1`,
      ).bind(completedAt, completedAt, job.id, leaseToken),
      env.DB.prepare(
        `UPDATE screenshot_attempts SET status = 'succeeded', finished_at = ?, elapsed_seconds = ?, byte_size = ?
         WHERE id = ? AND status = 'reserved' AND changes() = 1 AND EXISTS (SELECT 1 FROM link_screenshots
          WHERE link_id = ? AND object_key = ?)`,
      ).bind(
        completedAt,
        Math.max(
          0,
          completedAt - (await readAttemptStarted(env.DB, attemptId)),
        ),
        bytes.byteLength,
        attemptId,
        job.link_id,
        objectKey,
      ),
    ]);
    if (published.meta.changes !== 1) {
      await scheduleCleanup(env, objectKey, completedAt);
      await settleAttempt(env, attemptId, 'unknown_charge', completedAt);
      await fenceStaleLease(
        env,
        job,
        leaseToken,
        current.link.destination_url,
        completedAt,
      );
      return { state: 'stale' } as const;
    }
    return { state: 'succeeded', objectKey } as const;
  } catch (error) {
    const failedAt = operationNow();
    const code =
      error instanceof ScreenshotCaptureError ? error.code : 'capture_failed';
    if (objectKey) await scheduleCleanup(env, objectKey, failedAt);
    await settleAttempt(env, attemptId, 'failed', failedAt);
    const currentAttempt = job.attempt_count + 1;
    const canRetry =
      currentAttempt < 3 &&
      [
        'timeout',
        'provider_unavailable',
        'rate_limited',
        'storage_unavailable',
        'capture_failed',
      ].includes(code);
    const retryDelay =
      error instanceof ScreenshotCaptureError && error.retryAfter !== undefined
        ? Math.min(3600, Math.max(1, error.retryAfter))
        : RETRY_DELAYS[currentAttempt - 1] + (failedAt % 11);
    const retryAt = canRetry ? failedAt + retryDelay : null;
    const [failedJob] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE screenshot_jobs SET status = ?, available_at = COALESCE(?, available_at),
         last_error_code = ?, completed_at = ?, updated_at = ?, lease_token = NULL, lease_expires_at = NULL
         WHERE id = ? AND status = 'running' AND lease_token = ?`,
      ).bind(
        canRetry ? 'retry_wait' : 'failed',
        retryAt,
        code,
        canRetry ? null : failedAt,
        failedAt,
        job.id,
        leaseToken,
      ),
      env.DB.prepare(
        `UPDATE link_screenshots SET status = ?, current_job_id = ?, last_error_code = ?,
         next_retry_at = ?, updated_at = ? WHERE link_id = ? AND current_job_id = ?
         AND generation_id = ? AND target_hash = ? AND changes() = 1`,
      ).bind(
        canRetry ? 'queued' : 'failed',
        canRetry ? job.id : null,
        code,
        retryAt,
        failedAt,
        job.link_id,
        job.id,
        job.generation_id,
        job.target_hash,
      ),
    ]);
    if (canRetry && retryAt !== null && failedJob.meta.changes === 1) {
      try {
        await env.SCREENSHOT_QUEUE?.send(
          { jobId: job.id },
          { delaySeconds: Math.max(1, retryAt - failedAt) },
        );
      } catch {
        // Durable retry_wait remains available to the maintenance dispatcher.
      }
    }
    return failedJob.meta.changes === 0
      ? ({ state: 'stale' } as const)
      : canRetry
        ? ({ state: 'retry', retryAt, error: code } as const)
        : ({ state: 'failed', error: code } as const);
  }
}

function dailyLimitHit(
  settings: Awaited<ReturnType<typeof getScreenshotSettings>>,
  usage: number,
) {
  return usage >= settings.dailyLimit;
}

async function readUsage(db: D1Database, kind: string, bucket: string) {
  const row = await db
    .prepare(
      'SELECT attempts FROM screenshot_usage WHERE period_kind = ? AND bucket = ?',
    )
    .bind(kind, bucket)
    .first<{ attempts: number }>();
  return row?.attempts ?? 0;
}

async function readAttemptStarted(db: D1Database, attemptId: string) {
  const row = await db
    .prepare('SELECT started_at FROM screenshot_attempts WHERE id = ?')
    .bind(attemptId)
    .first<{ started_at: number }>();
  return row?.started_at ?? 0;
}

async function settleAttempt(
  env: ScreenshotEnv,
  attemptId: string,
  status: string,
  now: number,
) {
  await env.DB.prepare(
    `UPDATE screenshot_attempts SET status = ?, finished_at = ?, elapsed_seconds = MAX(0, ? - started_at)
     WHERE id = ? AND status = 'reserved'`,
  )
    .bind(status, now, now, attemptId)
    .run();
}

async function scheduleCleanup(env: ScreenshotEnv, key: string, now: number) {
  await env.DB.prepare(
    `INSERT INTO screenshot_cleanup (object_key, created_at, available_at) VALUES (?, ?, ?)
     ON CONFLICT(object_key) DO NOTHING`,
  )
    .bind(key, now, now)
    .run();
}

async function markBlocked(
  env: ScreenshotEnv,
  job: JobRow,
  code: string,
  now: number,
) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE screenshot_jobs SET status = 'cancelled', completed_at = ?, updated_at = ?,
       last_error_code = ?, lease_token = NULL, lease_expires_at = NULL WHERE id = ?
       AND status IN ('queued','running','retry_wait','pending_dispatch')`,
    ).bind(now, now, code, job.id),
    env.DB.prepare(
      `UPDATE link_screenshots SET status = 'blocked', current_job_id = NULL,
       object_key = NULL, object_etag = NULL, content_type = NULL, size_bytes = NULL,
       width = NULL, height = NULL, captured_at = NULL, updated_at = ?,
       last_error_code = ?, next_retry_at = NULL
       WHERE link_id = ? AND current_job_id = ? AND generation_id = ?`,
    ).bind(now, code, job.link_id, job.id, job.generation_id),
  ]);
}
