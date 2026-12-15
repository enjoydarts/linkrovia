import { runWeeklyAiReport } from '../src/lib/server/ai/weekly';
import { processClickRepair } from '../src/lib/server/analytics/click-repair';
import { runDailyClickRollup } from '../src/lib/server/analytics/click-rollup';
import {
  CloudflareAnalyticsRepository,
  type ClickAnalyticsEnv,
} from '../src/lib/server/analytics/cloudflare';
import { rollupConversions } from '../src/lib/server/conversions/rollup';
import {
  screenshotProvider,
  type ScreenshotBindings,
  type ScreenshotMessage,
} from '../src/lib/server/screenshots/config';
import { acceptScreenshotProbe } from '../src/lib/server/screenshots/diagnostics';
import { consumeScreenshotJob } from '../src/lib/server/screenshots/jobs';
import { maintainScreenshots } from '../src/lib/server/screenshots/maintenance';

const daySeconds = 86_400;
const schedule = '15,45 * * * *';

type RollupEnv = Pick<Cloudflare.Env, 'DB'> &
  Partial<Pick<Cloudflare.Env, 'AI'>> &
  ClickAnalyticsEnv &
  ScreenshotBindings;
type ClickRollupJob = 'daily' | 'reconcile';

async function reconciliationDate(
  db: D1Database,
  yesterday: string,
  now: number,
) {
  return db
    .prepare(
      `WITH RECURSIVE days(day, offset) AS (
         SELECT ?, 0
         UNION ALL SELECT date(day, '-1 day'), offset + 1 FROM days WHERE offset < 6
       )
       SELECT day FROM days LEFT JOIN rollup_jobs jobs ON jobs.day_utc = days.day
       WHERE (jobs.started_at IS NULL OR jobs.started_at <= ?)
         AND (jobs.completed_at IS NULL OR jobs.completed_at < ?)
       ORDER BY jobs.completed_at NULLS FIRST, jobs.started_at NULLS FIRST, days.offset
       LIMIT 1`,
    )
    .bind(yesterday, now - 3600, now - daySeconds)
    .first<string>('day');
}

async function rollupClicks(job: ClickRollupJob, env: RollupEnv, now: number) {
  if (!env.ANALYTICS_SQL) return;
  const analyticsRepository = new CloudflareAnalyticsRepository(
    env.ANALYTICS_SQL,
    env.LINKROVIA_CLICKS_DATASET,
  );
  if (job === 'reconcile') {
    const repair = await processClickRepair(env.DB, analyticsRepository);
    if (repair?.status === 'failed')
      throw new Error(`Click rollup repair: ${repair.code}`);
    if (repair) return;
  }

  const yesterday = new Date((now - daySeconds) * 1000)
    .toISOString()
    .slice(0, 10);
  const date =
    job === 'daily'
      ? yesterday
      : await reconciliationDate(env.DB, yesterday, now);
  if (!date) return;
  const result = await runDailyClickRollup({
    date,
    analyticsRepository,
    db: env.DB,
  });
  if (result.status === 'failed')
    throw new Error(`Click rollup: ${result.code}`);
}

async function runRollups(env: RollupEnv, scheduledTime: number) {
  const scheduledAt = new Date(scheduledTime);
  const minute = scheduledAt.getUTCMinutes();
  const hour = scheduledAt.getUTCHours();
  if (minute === 15 && hour === 4 && scheduledAt.getUTCDay() === 1) {
    await runWeeklyAiReport(env, scheduledAt);
    return;
  }
  const daily = minute === 15 && hour === 3;
  if (!daily && minute !== 45) return;
  const now = Math.floor(scheduledTime / 1000);

  // Wait for both jobs even when one fails, then report the failed invocation.
  const failed = (
    await Promise.allSettled([
      rollupClicks(daily ? 'daily' : 'reconcile', env, now),
      rollupConversions(env.DB, scheduledAt),
    ])
  ).find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

export default {
  async scheduled(controller, env) {
    const { cron, scheduledTime } = controller;
    if (cron !== schedule) return;
    const results = await Promise.allSettled([
      runRollups(env, scheduledTime),
      maintainScreenshots(env, Math.floor(scheduledTime / 1000)),
    ]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed)
      throw failed === results[0]
        ? failed.reason
        : new Error('Screenshot maintenance failed');
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      const id = message.body?.jobId;
      if (
        typeof id !== 'string' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
      ) {
        message.ack();
        continue;
      }
      try {
        if (
          !(await acceptScreenshotProbe(
            env.DB,
            id,
            Math.floor(Date.now() / 1000),
          ))
        ) {
          await consumeScreenshotJob(env, id, screenshotProvider(env));
        }
        message.ack();
      } catch {
        message.retry({ delaySeconds: 60 });
      }
    }
  },
} satisfies ExportedHandler<RollupEnv, ScreenshotMessage>;
