import { readFile, readdir } from 'node:fs/promises';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { getDb } from '../../src/lib/server/db/client';
import { getEffectiveTimeZone } from '../../src/lib/server/db/preferences';
import * as schema from '../../src/lib/server/db/schema';

let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;

beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });

  const migrations = new URL('../../migrations/', import.meta.url);
  for (const migration of (await readdir(migrations))
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(new URL(migration, migrations), 'utf8');
    const statements = unstable_splitSqlQuery(sql);
    await platform.env.DB.batch(
      statements.map((statement) => platform.env.DB.prepare(statement)),
    );
  }
}, 15_000);

afterAll(async () => {
  await platform?.dispose();
});

describe('D1 migrations', () => {
  it('provides all Drizzle tables and columns', async () => {
    const db = getDb(platform.env.DB);
    const tables = Object.values(schema).filter(
      (table) => table instanceof SQLiteTable,
    );
    for (const table of tables) {
      const config = getTableConfig(table);
      const result = await platform.env.DB.prepare(
        'SELECT name FROM pragma_table_info(?)',
      )
        .bind(config.name)
        .all<{ name: string }>();
      expect(result.results.map(({ name }) => name).sort()).toEqual(
        config.columns.map(({ name }) => name).sort(),
      );
    }
    expect(await db.select().from(schema.setupState)).toEqual([
      {
        singleton: 1,
        completedAt: null,
        ownerUserId: null,
        tokenConsumedAt: null,
        deploymentHostname: null,
        managementHostname: null,
        managementOperationId: null,
        managementOperationExpiresAt: null,
      },
    ]);
  });

  it('enforces domain-scoped slug uniqueness and link protection checks', async () => {
    const db = getDb(platform.env.DB);
    await db.insert(schema.domains).values([
      { id: 'first', hostname: 'go.example.com', isPrimary: 1 },
      { id: 'second', hostname: 'go.example.org' },
    ]);
    const link = { slug: 'guide', destinationUrl: 'https://example.com' };
    await db
      .insert(schema.links)
      .values({ id: 'a', domainId: 'first', ...link });
    await db
      .insert(schema.links)
      .values({ id: 'b', domainId: 'second', ...link });
    await expect(
      db.insert(schema.links).values({ id: 'c', domainId: 'first', ...link }),
    ).rejects.toThrow();
    await expect(
      db.insert(schema.links).values({
        id: 'd',
        domainId: 'first',
        slug: 'protected',
        destinationUrl: link.destinationUrl,
        protectionMode: 'password',
      }),
    ).rejects.toThrow();
  });

  it('reads stored instance timezone preferences with a user override and a UTC fallback', async () => {
    const db = getDb(platform.env.DB);
    expect(await getEffectiveTimeZone(db)).toBe('UTC');
    await db
      .insert(schema.appSettings)
      .values({ key: 'default_timezone', jsonValue: '"Asia/Tokyo"' });
    expect(await getEffectiveTimeZone(db)).toBe('Asia/Tokyo');
    expect(await getEffectiveTimeZone(db, 'Europe/Rome')).toBe('Europe/Rome');
  });

  it('adds screenshot storage and atomically invalidates stale targets', async () => {
    const d1 = platform.env.DB;
    await d1
      .prepare('INSERT INTO domains (id, hostname) VALUES (?, ?)')
      .bind('screenshot-domain', 'screenshots.example.com')
      .run();
    await d1
      .prepare(
        'INSERT INTO links (id, domain_id, slug, destination_url) VALUES (?, ?, ?, ?)',
      )
      .bind(
        'screenshot-link',
        'screenshot-domain',
        'preview',
        'https://one.example',
      )
      .run();
    await d1
      .prepare(
        `INSERT INTO link_screenshots
           (link_id, generation_id, target_hash, status, object_key, content_type, size_bytes)
         VALUES (?, ?, ?, 'ready', ?, 'image/jpeg', 128)`,
      )
      .bind(
        'screenshot-link',
        'generation-1',
        'hash-1',
        'screenshots/v1/link/generation/image.jpg',
      )
      .run();
    await d1
      .prepare(
        `INSERT INTO screenshot_jobs
           (id, link_id, generation_id, target_hash, reason, status)
         VALUES (?, ?, ?, ?, 'manual', 'queued')`,
      )
      .bind('screenshot-job', 'screenshot-link', 'generation-1', 'hash-1')
      .run();

    await d1
      .prepare('UPDATE links SET title = ? WHERE id = ?')
      .bind('A harmless edit', 'screenshot-link')
      .run();
    const preserved = await d1
      .prepare('SELECT object_key FROM link_screenshots WHERE link_id = ?')
      .bind('screenshot-link')
      .first<{ object_key: string }>();
    expect(preserved?.object_key).toBe(
      'screenshots/v1/link/generation/image.jpg',
    );

    await d1
      .prepare('UPDATE links SET destination_url = ? WHERE id = ?')
      .bind('https://two.example', 'screenshot-link')
      .run();
    expect(
      await d1
        .prepare('SELECT link_id FROM link_screenshots WHERE link_id = ?')
        .bind('screenshot-link')
        .first(),
    ).toBeNull();
    expect(
      await d1
        .prepare('SELECT status FROM screenshot_jobs WHERE id = ?')
        .bind('screenshot-job')
        .first<{ status: string }>(),
    ).toMatchObject({ status: 'cancelled' });
    expect(
      await d1
        .prepare(
          'SELECT object_key FROM screenshot_cleanup WHERE object_key = ?',
        )
        .bind('screenshots/v1/link/generation/image.jpg')
        .first(),
    ).not.toBeNull();
  });

  it('reserves daily and monthly screenshot attempts in one insert', async () => {
    const d1 = platform.env.DB;
    const startedAt = Date.UTC(2026, 11, 15, 12) / 1000;
    await d1
      .prepare(
        `INSERT INTO screenshot_attempts
           (id, job_id, link_id, generation_id, started_at, reserved_seconds)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind('lease-1', 'job-1', 'link-1', 'generation-1', startedAt, 30)
      .run();
    await d1
      .prepare(
        `UPDATE screenshot_attempts
         SET status = 'succeeded', finished_at = ?, elapsed_seconds = ?, byte_size = ?
         WHERE id = ?`,
      )
      .bind(startedAt + 8, 8, 128, 'lease-1')
      .run();

    const usage = await d1
      .prepare(
        'SELECT period_kind, bucket, attempts, reserved_seconds, successes, failures, bytes FROM screenshot_usage ORDER BY period_kind',
      )
      .all<{
        period_kind: string;
        bucket: string;
        attempts: number;
        reserved_seconds: number;
        successes: number;
        failures: number;
        bytes: number;
      }>();
    expect(usage.results).toEqual([
      {
        period_kind: 'day',
        bucket: '2026-12-15',
        attempts: 1,
        reserved_seconds: 30,
        successes: 1,
        failures: 0,
        bytes: 128,
      },
      {
        period_kind: 'month',
        bucket: '2026-12',
        attempts: 1,
        reserved_seconds: 30,
        successes: 1,
        failures: 0,
        bytes: 128,
      },
    ]);
  });
});
