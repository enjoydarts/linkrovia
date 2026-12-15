import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_splitSqlQuery } from 'wrangler';
import type { ScreenshotEnv } from '../../src/lib/server/screenshots/config';
import { maintainScreenshots } from '../../src/lib/server/screenshots/maintenance';

let sqlite: DatabaseSync;
let env: ScreenshotEnv;

function createD1(database: DatabaseSync): D1Database {
  const wrap = (sql: string, args: unknown[] = []) => ({
    bind(...values: unknown[]) {
      return wrap(sql, values);
    },
    async first<T>(column?: string): Promise<T | null> {
      const row = database.prepare(sql).get(...(args as SQLInputValue[])) as
        Record<string, unknown> | undefined;
      if (!row) return null;
      return (column ? row[column] : row) as T;
    },
    async all<T>() {
      const results = database
        .prepare(sql)
        .all(...(args as SQLInputValue[])) as T[];
      return { results, success: true, meta: { changes: results.length } };
    },
    async run() {
      const result = database.prepare(sql).run(...(args as SQLInputValue[]));
      return { success: true, meta: { changes: Number(result.changes) } };
    },
  });
  return {
    prepare: (sql: string) => wrap(sql),
    async batch(statements: D1PreparedStatement[]) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;
}

function bucket(deleted: string[] = [], listCalls: number[] = []) {
  return {
    delete: async (key: string) => {
      deleted.push(key);
    },
    list: async () => {
      listCalls.push(1);
      return { objects: [], truncated: false };
    },
  } as unknown as R2Bucket;
}

function objectKey(index: number) {
  const id = `00000000-0000-7000-8000-${index.toString().padStart(12, '0')}`;
  return `screenshots/v1/${id}/${id}/${id}.jpg`;
}

async function resetData({
  enabled = true,
  epoch = 'maintenance-epoch',
  purgeToken = null,
}: {
  enabled?: boolean;
  epoch?: string;
  purgeToken?: string | null;
} = {}) {
  await env.DB.prepare('DELETE FROM screenshot_attempts').run();
  await env.DB.prepare('DELETE FROM screenshot_usage').run();
  await env.DB.prepare('DELETE FROM screenshot_cleanup').run();
  await env.DB.prepare('DELETE FROM screenshot_jobs').run();
  await env.DB.prepare('DELETE FROM link_screenshots').run();
  await env.DB.prepare('DELETE FROM links').run();
  await env.DB.prepare('DELETE FROM domains').run();
  await env.DB.prepare(
    "DELETE FROM app_settings WHERE key LIKE 'screenshots%'",
  ).run();
  await env.DB.prepare(
    `INSERT INTO app_settings (key, json_value) VALUES ('screenshots', ?)
     ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value`,
  )
    .bind(
      JSON.stringify({
        enabled,
        autoCapture: false,
        listThumbnails: false,
        dailyLimit: 30,
        monthlyLimit: 500,
        epoch,
        purgeToken,
      }),
    )
    .run();
}

async function addLink(id: string) {
  await env.DB.prepare(
    `INSERT INTO domains (id, hostname, is_active, connection_status)
     VALUES (?, ?, 1, 'active')`,
  )
    .bind(`domain-${id}`, `${id}.short.example`)
    .run();
  await env.DB.prepare(
    `INSERT INTO links (id, domain_id, slug, destination_url)
     VALUES (?, ?, 'slug', 'https://example.com')`,
  )
    .bind(id, `domain-${id}`)
    .run();
}

beforeAll(async () => {
  sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const migration of (await readdir(migrations))
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(new URL(migration, migrations), 'utf8');
    for (const statement of unstable_splitSqlQuery(sql)) sqlite.exec(statement);
  }
  env = { DB: createD1(sqlite) };
}, 15_000);

afterAll(() => sqlite?.close());

describe('screenshot scheduled maintenance', () => {
  it('does no D1 work in the standard profile without the R2 binding', async () => {
    const standard = {
      DB: {
        prepare() {
          throw new Error('Unexpected D1 access without optional bindings');
        },
      },
    } as unknown as ScreenshotEnv;
    await expect(
      maintainScreenshots(standard, 1_800_000_000),
    ).resolves.toBeUndefined();
  });

  it('redelivers stale queued and expired running jobs within the current epoch', async () => {
    await resetData();
    await addLink('redelivery');
    await addLink('expired');
    const sent: Array<{ jobId: string }> = [];
    env.SCREENSHOT_QUEUE = {
      send: async (message: { jobId: string }) => sent.push(message),
    } as unknown as Queue<{ jobId: string }>;
    env.SCREENSHOTS = bucket();
    const now = 1_800_000_000;
    await env.DB.prepare(
      `INSERT INTO screenshot_jobs
       (id, link_id, generation_id, target_hash, reason, status, settings_epoch,
        attempt_count, queued_at, created_at, updated_at)
       VALUES ('stale-queued', 'redelivery', 'generation-1', 'hash-1', 'manual',
        'queued', 'maintenance-epoch', 0, ?, ?, ?)`,
    )
      .bind(now - 121, now - 300, now - 121)
      .run();
    await env.DB.prepare(
      `INSERT INTO screenshot_jobs
       (id, link_id, generation_id, target_hash, reason, status, settings_epoch,
        attempt_count, lease_token, lease_expires_at, created_at, updated_at)
       VALUES ('expired-lease', 'expired', 'generation-2', 'hash-2', 'manual',
        'running', 'maintenance-epoch', 1, 'lease-1', ?, ?, ?)`,
    )
      .bind(now - 1, now - 300, now - 1)
      .run();

    const result = await maintainScreenshots(env, now);
    expect(result?.dispatched).toBe(2);
    expect(sent.map(({ jobId }) => jobId).sort()).toEqual([
      'expired-lease',
      'stale-queued',
    ]);
    expect(
      await env.DB.prepare(
        "SELECT status FROM screenshot_jobs WHERE id = 'expired-lease'",
      ).first(),
    ).toMatchObject({ status: 'running' });
  });

  it('purges image pointers in bounded work and clears the token after R2 cleanup', async () => {
    const token = 'purge-generation-1';
    await resetData({ enabled: false, epoch: token, purgeToken: token });
    await addLink('purge-link');
    const removed: string[] = [];
    env.SCREENSHOTS = bucket(removed);
    await env.DB.prepare(
      `INSERT INTO link_screenshots
       (link_id, generation_id, target_hash, status, object_key, content_type, size_bytes)
       VALUES ('purge-link', 'generation-purge', 'hash', 'ready',
        'screenshots/v1/00000000-0000-7000-8000-000000000001/00000000-0000-7000-8000-000000000002/00000000-0000-7000-8000-000000000003.jpg', 'image/jpeg', 200)`,
    ).run();

    await maintainScreenshots(env, 1_800_000_000);
    expect(removed).toEqual([
      'screenshots/v1/00000000-0000-7000-8000-000000000001/00000000-0000-7000-8000-000000000002/00000000-0000-7000-8000-000000000003.jpg',
    ]);
    expect(
      await env.DB.prepare('SELECT 1 FROM link_screenshots LIMIT 1').first(),
    ).toBeNull();
    const setting = await env.DB.prepare(
      "SELECT json_value FROM app_settings WHERE key = 'screenshots'",
    ).first<{ json_value: string }>();
    expect(JSON.parse(setting!.json_value).purgeToken).toBeNull();
  });

  it('processes up to 50 R2 cleanup deletes per pass', async () => {
    await resetData({ enabled: false });
    const removed: string[] = [];
    const listCalls: number[] = [];
    env.SCREENSHOTS = bucket(removed, listCalls);
    for (let index = 1; index <= 55; index += 1) {
      await env.DB.prepare(
        'INSERT INTO screenshot_cleanup (object_key, created_at, available_at) VALUES (?, ?, ?)',
      )
        .bind(objectKey(index), 1_800_000_000, 1_800_000_000)
        .run();
    }

    const result = await maintainScreenshots(env, 1_800_000_000);
    expect(result?.objectsDeleted).toBe(50);
    expect(removed).toHaveLength(50);
    expect(listCalls).toHaveLength(0);
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM screenshot_cleanup',
      ).first(),
    ).toMatchObject({ count: 5 });
  });

  it('keeps purge job cancellation within the shared job budget', async () => {
    const token = 'purge-job-generation';
    await resetData({ enabled: false, epoch: token, purgeToken: token });
    env.SCREENSHOTS = bucket();
    for (let index = 1; index <= 24; index += 1) {
      const linkId = `purge-job-${index}`;
      await addLink(linkId);
      await env.DB.prepare(
        `INSERT INTO screenshot_jobs
         (id, link_id, generation_id, target_hash, reason, status, settings_epoch)
         VALUES (?, ?, ?, 'hash', 'manual', 'queued', ?)`,
      )
        .bind(`job-${index}`, linkId, `generation-${index}`, 'pre-purge-epoch')
        .run();
      await env.DB.prepare(
        `INSERT INTO link_screenshots (link_id, generation_id, target_hash, status, current_job_id)
         VALUES (?, ?, 'hash', 'queued', ?)`,
      )
        .bind(linkId, `generation-${index}`, `job-${index}`)
        .run();
    }

    await maintainScreenshots(env, Math.floor(Date.now() / 1000));
    const jobs = await env.DB.prepare(
      `SELECT status, COUNT(*) AS count FROM screenshot_jobs GROUP BY status ORDER BY status`,
    ).all<{ status: string; count: number }>();
    expect(
      jobs.results.find(({ status }) => status === 'cancelled')?.count,
    ).toBe(20);
    expect(
      jobs.results.find(({ status }) => status === 'queued')?.count ?? 0,
    ).toBe(4);
  });

  it('does not cancel fresh jobs if screenshots are re-enabled during maintenance', async () => {
    const oldEpoch = 'disabled-epoch';
    await resetData({ enabled: false, epoch: oldEpoch });
    await addLink('reenabled');
    env.SCREENSHOTS = bucket();
    await env.DB.prepare(
      `INSERT INTO screenshot_jobs
       (id, link_id, generation_id, target_hash, reason, status, settings_epoch)
       VALUES ('fresh-job', 'reenabled', 'fresh-generation', 'fresh-hash',
        'manual', 'queued', 'fresh-epoch')`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO link_screenshots
       (link_id, generation_id, target_hash, status, current_job_id)
       VALUES ('reenabled', 'fresh-generation', 'fresh-hash', 'queued', 'fresh-job')`,
    ).run();

    const database = env.DB;
    let changed = false;
    env.DB = {
      prepare(sql: string) {
        const statement = database.prepare(sql);
        if (
          sql.trim() !==
          "SELECT json_value FROM app_settings WHERE key = 'screenshots'"
        )
          return statement;
        const replaceSettings = () => {
          if (changed) return;
          changed = true;
          const enabled = JSON.stringify({
            enabled: true,
            autoCapture: false,
            listThumbnails: false,
            dailyLimit: 30,
            monthlyLimit: 500,
            epoch: 'fresh-epoch',
            purgeToken: null,
          });
          sqlite
            .prepare(
              "UPDATE app_settings SET json_value = ? WHERE key = 'screenshots'",
            )
            .run(enabled);
        };
        const afterRead = async <T>(read: () => Promise<T>) => {
          const value = await read();
          replaceSettings();
          return value;
        };
        return {
          async first<T>(column?: string): Promise<T | null> {
            return afterRead(() =>
              column ? statement.first<T>(column) : statement.first<T>(),
            );
          },
          bind(...values: unknown[]) {
            const bound = statement.bind(...values);
            return {
              async first<T>(column?: string): Promise<T | null> {
                return afterRead(() =>
                  column ? bound.first<T>(column) : bound.first<T>(),
                );
              },
            };
          },
        } as unknown as D1PreparedStatement;
      },
      batch: (statements: D1PreparedStatement[]) => database.batch(statements),
    } as D1Database;
    try {
      await maintainScreenshots(env, Math.floor(Date.now() / 1000));
    } finally {
      env.DB = database;
    }

    expect(
      await env.DB.prepare(
        "SELECT status FROM screenshot_jobs WHERE id = 'fresh-job'",
      ).first(),
    ).toMatchObject({ status: 'queued' });
    expect(
      await env.DB.prepare(
        "SELECT current_job_id FROM link_screenshots WHERE link_id = 'reenabled'",
      ).first(),
    ).toMatchObject({ current_job_id: 'fresh-job' });
  });
});
