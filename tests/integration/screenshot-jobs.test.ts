import { readFile, readdir } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import {
  consumeScreenshotJob,
  dispatchScreenshotJob,
  enqueueScreenshot,
} from '../../src/lib/server/screenshots/jobs';
import type {
  ScreenshotEnv,
  ScreenshotProvider,
} from '../../src/lib/server/screenshots/config';

let env: ScreenshotEnv;
let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;

beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });
  env = { DB: platform.env.DB };
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const migration of (await readdir(migrations))
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(new URL(migration, migrations), 'utf8');
    await env.DB.batch(
      unstable_splitSqlQuery(sql).map((statement) => env.DB.prepare(statement)),
    );
  }
}, 15_000);

afterAll(async () => {
  await platform?.dispose();
});

async function imageResponse() {
  const bytes = await readFile(
    new URL('../fixtures/screenshots/sample.jpg', import.meta.url),
  );
  return new Response(bytes, {
    status: 200,
    headers: { 'Content-Type': 'image/jpeg' },
  });
}

function provider(
  capture: (url: string) => Promise<Response> = async () => imageResponse(),
): ScreenshotProvider {
  return { capture };
}

async function resetData(dailyLimit = 30) {
  const db = env.DB;
  await db.prepare('DELETE FROM screenshot_attempts').run();
  await db.prepare('DELETE FROM screenshot_usage').run();
  await db.prepare('DELETE FROM screenshot_cleanup').run();
  await db.prepare('DELETE FROM links').run();
  await db.prepare('DELETE FROM domains').run();
  await db.prepare("DELETE FROM app_settings WHERE key = 'screenshots'").run();
  await db
    .prepare(
      `INSERT INTO app_settings (key, json_value) VALUES ('screenshots', ?)`,
    )
    .bind(
      JSON.stringify({
        enabled: true,
        autoCapture: false,
        listThumbnails: false,
        dailyLimit,
        monthlyLimit: 500,
        epoch: 'test-epoch',
        purgeToken: null,
      }),
    )
    .run();
}

async function addLink(
  id: string,
  destination = 'https://www.cloudflare.com/page',
) {
  await env.DB.prepare(
    `INSERT INTO domains (id, hostname, is_active, connection_status) VALUES (?, ?, 1, 'active')`,
  )
    .bind(`domain-${id}`, `short-${id}.com`)
    .run();
  await env.DB.prepare(
    `INSERT INTO links (id, domain_id, slug, destination_url) VALUES (?, ?, 'preview', ?)`,
  )
    .bind(id, `domain-${id}`, destination)
    .run();
}

function bindings(send?: (message: { jobId: string }) => Promise<void>) {
  const messages: Array<{ jobId: string }> = [];
  const objects = new Map<string, Uint8Array>();
  env.SCREENSHOT_QUEUE = {
    send: async (message: { jobId: string }) => {
      if (send) await send(message);
      messages.push(message);
    },
  } as unknown as Queue<{ jobId: string }>;
  env.SCREENSHOTS = {
    put: async (key: string, value: Uint8Array) => {
      objects.set(key, value);
      return { etag: 'test-etag' };
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
  } as unknown as R2Bucket;
  return { messages, objects };
}

describe('screenshot durable jobs', () => {
  it('deduplicates queue deliveries and publishes one private current image', async () => {
    await resetData();
    await addLink('duplicate');
    const store = bindings();
    const queued = await enqueueScreenshot(env, 'duplicate', 'manual', {
      provider: provider(),
      now: 1_800_000_000,
    });
    expect(queued).toHaveProperty('jobId');
    const jobId = (queued as { jobId: string }).jobId;
    expect(store.messages).toEqual([{ jobId }]);
    const [first, duplicate] = await Promise.all([
      consumeScreenshotJob(env, jobId, provider(), 1_800_000_001),
      consumeScreenshotJob(env, jobId, provider(), 1_800_000_001),
    ]);
    expect([first.state, duplicate.state].sort()).toEqual([
      'duplicate',
      'succeeded',
    ]);
    expect(store.objects.size).toBe(1);
    expect(
      await env.DB.prepare('SELECT status FROM screenshot_jobs WHERE id = ?')
        .bind(jobId)
        .first(),
    ).toMatchObject({ status: 'succeeded' });
  });

  it('retakes the same target while keeping its previous image visible until replacement', async () => {
    await resetData();
    await addLink('retake');
    const store = bindings();
    const start = 1_800_000_050;
    const first = await enqueueScreenshot(env, 'retake', 'manual', {
      provider: provider(),
      now: start,
    });
    const firstId = (first as { jobId: string }).jobId;
    await consumeScreenshotJob(env, firstId, provider(), start + 1);
    const original = await env.DB.prepare(
      'SELECT object_key FROM link_screenshots WHERE link_id = ?',
    )
      .bind('retake')
      .first<{ object_key: string }>();

    const second = await enqueueScreenshot(env, 'retake', 'manual', {
      provider: provider(),
      now: start + 61,
    });
    const secondId = (second as { jobId: string }).jobId;
    const queuedPointer = await env.DB.prepare(
      'SELECT status, object_key FROM link_screenshots WHERE link_id = ?',
    )
      .bind('retake')
      .first<{ status: string; object_key: string }>();
    expect(queuedPointer).toEqual({
      status: 'queued',
      object_key: original?.object_key,
    });

    await consumeScreenshotJob(env, secondId, provider(), start + 62);
    const readyPointer = await env.DB.prepare(
      'SELECT status, object_key FROM link_screenshots WHERE link_id = ?',
    )
      .bind('retake')
      .first<{ status: string; object_key: string }>();
    expect(readyPointer?.status).toBe('ready');
    expect(readyPointer?.object_key).not.toBe(original?.object_key);
    expect(
      await env.DB.prepare(
        'SELECT object_key FROM screenshot_cleanup WHERE object_key = ?',
      )
        .bind(original?.object_key)
        .first(),
    ).not.toBeNull();
    expect(store.objects.size).toBe(2);
  });

  it('recovers queue send failures from the durable outbox', async () => {
    await resetData();
    await addLink('queue-recovery');
    let failSend = true;
    const store = bindings(async () => {
      if (failSend) throw new Error('Queue unavailable');
    });
    const now = 1_800_000_120;
    const queued = await enqueueScreenshot(env, 'queue-recovery', 'manual', {
      provider: provider(),
      now,
    });
    const jobId = (queued as { jobId: string }).jobId;
    expect(
      await env.DB.prepare(
        'SELECT status, available_at FROM screenshot_jobs WHERE id = ?',
      )
        .bind(jobId)
        .first(),
    ).toMatchObject({ status: 'pending_dispatch', available_at: now + 30 });
    expect(await dispatchScreenshotJob(env, jobId, now + 29)).toBe(false);
    failSend = false;
    expect(await dispatchScreenshotJob(env, jobId, now + 30)).toBe(true);
    expect(store.messages).toEqual([{ jobId }]);
  });

  it('fences an in-flight capture when the feature is disabled', async () => {
    await resetData();
    await addLink('feature-off');
    const store = bindings();
    const start = 1_800_000_150;
    const queued = await enqueueScreenshot(env, 'feature-off', 'manual', {
      provider: provider(),
      now: start,
    });
    const jobId = (queued as { jobId: string }).jobId;
    let finishCapture!: (response: Response) => void;
    let captureStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      captureStarted = resolve;
    });
    const capture = provider(
      () =>
        new Promise<Response>((resolve) => {
          finishCapture = resolve;
          captureStarted();
        }),
    );
    const running = consumeScreenshotJob(env, jobId, capture, start + 1);
    await started;
    const settings = JSON.parse(
      (await env.DB.prepare(
        "SELECT json_value FROM app_settings WHERE key = 'screenshots'",
      ).first<string>('json_value'))!,
    );
    settings.enabled = false;
    settings.epoch = 'disabled-epoch';
    await env.DB.prepare(
      "UPDATE app_settings SET json_value = ? WHERE key = 'screenshots'",
    )
      .bind(JSON.stringify(settings))
      .run();
    finishCapture(await imageResponse());

    expect(await running).toMatchObject({ state: 'stale' });
    expect(
      await env.DB.prepare('SELECT status FROM screenshot_jobs WHERE id = ?')
        .bind(jobId)
        .first(),
    ).toMatchObject({ status: 'cancelled' });
    expect(
      await env.DB.prepare(
        'SELECT status, current_job_id, object_key FROM link_screenshots WHERE link_id = ?',
      )
        .bind('feature-off')
        .first(),
    ).toMatchObject({
      status: 'blocked',
      current_job_id: null,
      object_key: null,
    });
    expect(
      await env.DB.prepare('SELECT object_key FROM screenshot_cleanup').first(),
    ).toMatchObject({
      object_key: expect.stringContaining('screenshots/v1/feature-off/'),
    });
    expect(store.objects.size).toBe(1);
  });

  it('refuses stale publish after a destination change and queues the orphan object for cleanup', async () => {
    await resetData();
    await addLink('stale');
    const store = bindings();
    const queued = await enqueueScreenshot(env, 'stale', 'manual', {
      provider: provider(),
      now: 1_800_000_100,
    });
    const jobId = (queued as { jobId: string }).jobId;
    const result = await consumeScreenshotJob(
      env,
      jobId,
      provider(async () => {
        await env.DB.prepare(
          'UPDATE links SET destination_url = ? WHERE id = ?',
        )
          .bind('https://www.cloudflare.com/changed', 'stale')
          .run();
        return imageResponse();
      }),
      1_800_000_101,
    );
    expect(result.state).toBe('stale');
    expect(store.objects.size).toBe(1);
    expect(
      await env.DB.prepare(
        'SELECT object_key FROM link_screenshots WHERE link_id = ?',
      )
        .bind('stale')
        .first(),
    ).toBeNull();
    expect(
      await env.DB.prepare(
        'SELECT object_key FROM screenshot_cleanup WHERE object_key LIKE ?',
      )
        .bind('screenshots/v1/stale/%')
        .first(),
    ).toMatchObject({
      object_key: expect.stringContaining('screenshots/v1/stale/'),
    });
  });

  it('backs off transient provider failures and stops after three reserved attempts', async () => {
    await resetData();
    await addLink('retry');
    bindings();
    const start = 1_800_000_200;
    const queued = await enqueueScreenshot(env, 'retry', 'manual', {
      provider: provider(),
      now: start,
    });
    const jobId = (queued as { jobId: string }).jobId;
    const failedProvider = provider(
      async () => new Response('busy', { status: 503 }),
    );
    const firstRetry = await consumeScreenshotJob(
      env,
      jobId,
      failedProvider,
      start + 1,
    );
    expect(firstRetry.state).toBe('retry');
    const firstRetryAt = firstRetry.retryAt!;
    expect(firstRetryAt).toBeGreaterThanOrEqual(start + 61);
    expect(firstRetryAt).toBeLessThanOrEqual(start + 71);
    expect(await dispatchScreenshotJob(env, jobId, firstRetryAt - 1)).toBe(
      false,
    );
    expect(await dispatchScreenshotJob(env, jobId, firstRetryAt)).toBe(true);
    const secondRetry = await consumeScreenshotJob(
      env,
      jobId,
      failedProvider,
      firstRetryAt + 1,
    );
    expect(secondRetry.state).toBe('retry');
    const secondRetryAt = secondRetry.retryAt!;
    expect(secondRetryAt).toBeGreaterThanOrEqual(firstRetryAt + 301);
    expect(secondRetryAt).toBeLessThanOrEqual(firstRetryAt + 311);
    expect(await dispatchScreenshotJob(env, jobId, secondRetryAt)).toBe(true);
    expect(
      await consumeScreenshotJob(env, jobId, failedProvider, secondRetryAt + 1),
    ).toMatchObject({ state: 'failed', error: 'provider_unavailable' });
    expect(
      await env.DB.prepare(
        'SELECT attempt_count, status FROM screenshot_jobs WHERE id = ?',
      )
        .bind(jobId)
        .first(),
    ).toMatchObject({ attempt_count: 3, status: 'failed' });
  });

  it('enforces the daily cap again at claim, including concurrent queue work', async () => {
    await resetData(2);
    await addLink('cap-one');
    await addLink('cap-two');
    bindings();
    const now = 1_800_000_400;
    const first = await enqueueScreenshot(env, 'cap-one', 'manual', {
      provider: provider(),
      now,
    });
    const second = await enqueueScreenshot(env, 'cap-two', 'manual', {
      provider: provider(),
      now,
    });
    const settings = JSON.parse(
      (await env.DB.prepare(
        "SELECT json_value FROM app_settings WHERE key = 'screenshots'",
      ).first<string>('json_value'))!,
    );
    settings.dailyLimit = 1;
    await env.DB.prepare(
      "UPDATE app_settings SET json_value = ? WHERE key = 'screenshots'",
    )
      .bind(JSON.stringify(settings))
      .run();
    expect(first).toHaveProperty('jobId');
    expect(second).toHaveProperty('jobId');
    const firstId = (first as { jobId: string }).jobId;
    const secondId = (second as { jobId: string }).jobId;
    const results = await Promise.all([
      consumeScreenshotJob(env, firstId, provider(), now + 1),
      consumeScreenshotJob(env, secondId, provider(), now + 1),
    ]);
    expect(
      results.filter((result) => result.state === 'succeeded'),
    ).toHaveLength(1);
    expect(results.filter((result) => result.state === 'quota')).toHaveLength(
      1,
    );
    expect(
      await env.DB.prepare(
        "SELECT attempts FROM screenshot_usage WHERE period_kind = 'day' AND bucket = ?",
      )
        .bind(new Date(now * 1000).toISOString().slice(0, 10))
        .first(),
    ).toMatchObject({ attempts: 1 });
  });
});
