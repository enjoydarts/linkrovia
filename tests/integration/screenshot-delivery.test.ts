import { readFile, readdir } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { readScreenshotImage } from '../../src/lib/server/screenshots/image';
import {
  changeScreenshotSettings,
  getScreenshotSettings,
} from '../../src/lib/server/screenshots/settings';
import { screenshotTargetHash } from '../../src/lib/server/screenshots/target';
import {
  readScreenshotObject,
  readScreenshotView,
} from '../../src/lib/server/screenshots/view';

vi.mock('../../src/lib/server/screenshots/config', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('../../src/lib/server/screenshots/config')
    >();
  return {
    ...original,
    screenshotReadiness: () => ({
      state: 'ready',
      storage: true,
      queue: true,
      browser: true,
    }),
  };
});

const id = '018f1111-0000-7000-8000-000000000001';
const generation = '018f1111-0000-7000-8000-000000000002';
const objectKey = `screenshots/v1/${id}/${generation}/018f1111-0000-7000-8000-000000000003.jpg`;
let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
let jpeg: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const name of (await readdir(migrations))
    .filter((file) => file.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(new URL(name, migrations), 'utf8');
    await platform.env.DB.batch(
      unstable_splitSqlQuery(sql).map((statement) =>
        platform.env.DB.prepare(statement),
      ),
    );
  }
  jpeg = await readScreenshotImage(
    new Response(
      await readFile(
        new URL('../fixtures/screenshots/sample.jpg', import.meta.url),
      ),
      {
        headers: { 'content-type': 'image/jpeg' },
      },
    ),
  );
}, 15_000);

afterAll(async () => {
  await platform?.dispose();
});

it('serves only the current version, hides it immediately on disable, and does no R2 read after target changes', async () => {
  const db = platform.env.DB;
  const target = new URL('https://example.org/guide');
  const hash = await screenshotTargetHash(target);
  await db.batch([
    db.prepare(
      "INSERT INTO domains (id, hostname, connection_status) VALUES ('short', 'short.example.com', 'active')",
    ),
    db
      .prepare(
        "INSERT INTO links (id, domain_id, slug, destination_url) VALUES (?, 'short', 'guide', ?)",
      )
      .bind(id, target.href),
    db.prepare(
      "INSERT INTO app_settings (key, json_value) VALUES ('screenshots', '{\"enabled\": true}')",
    ),
    db
      .prepare(
        `INSERT INTO link_screenshots (link_id, generation_id, target_hash, status, object_key, object_etag, content_type, size_bytes, width, height, captured_at)
      VALUES (?, ?, ?, 'ready', ?, 'test-etag', 'image/jpeg', ?, 1280, 720, unixepoch())`,
      )
      .bind(id, generation, hash, objectKey, jpeg.byteLength),
  ]);
  const get = vi.fn(async (_key: string) => ({
    etag: 'test-etag',
    size: jpeg.byteLength,
    body: new Response(jpeg).body,
  }));
  const env = { DB: db, SCREENSHOTS: { get } as unknown as R2Bucket };
  const info = await readScreenshotView(env, id, 'short.example.com');
  expect(info).toMatchObject({
    status: 'ready',
    hasImage: true,
    width: 1280,
    height: 720,
  });
  expect(JSON.stringify(info)).not.toContain(objectKey);
  const version = info!.version!;
  expect(
    await readScreenshotObject(env, id, 'short.example.com', 'a'.repeat(64)),
  ).toBeNull();
  expect(get).not.toHaveBeenCalled();
  const object = await readScreenshotObject(
    env,
    id,
    'short.example.com',
    version,
  );
  expect(
    new Uint8Array(await new Response(object?.body).arrayBuffer()),
  ).toEqual(jpeg);
  expect(get).toHaveBeenCalledOnce();

  get.mockImplementationOnce(async () => {
    await db
      .prepare(
        `UPDATE app_settings SET json_value = '{"enabled":false}' WHERE key = 'screenshots'`,
      )
      .run();
    return {
      etag: 'test-etag',
      size: jpeg.byteLength,
      body: new Response(jpeg).body,
    };
  });
  expect(
    await readScreenshotObject(env, id, 'short.example.com', version),
  ).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
  expect(
    await readScreenshotObject(env, id, 'short.example.com', version),
  ).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
  await db.batch([
    db.prepare(
      `UPDATE app_settings SET json_value = '{"enabled":true}' WHERE key = 'screenshots'`,
    ),
    db
      .prepare('UPDATE links SET destination_url = ? WHERE id = ?')
      .bind('https://example.org/new', id),
  ]);
  expect(
    await readScreenshotObject(env, id, 'short.example.com', version),
  ).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
  expect(
    await db
      .prepare('SELECT object_key FROM screenshot_cleanup')
      .first('object_key'),
  ).toBe(objectKey);
});

it('saves owner preferences with an audit event and refuses enablement without screenshot resources', async () => {
  const db = platform.env.DB;
  await db.batch([
    db.prepare("DELETE FROM app_settings WHERE key = 'screenshots'"),
    db.prepare(
      "INSERT INTO users (id, email, password_hash, role) VALUES ('owner', 'owner@example.org', 'unused', 'owner')",
    ),
  ]);
  const initial = await getScreenshotSettings(db);
  expect(initial).toMatchObject({
    enabled: false,
    autoCapture: false,
    dailyLimit: 30,
    monthlyLimit: 500,
  });
  const changes = { ...initial, dailyLimit: 31 };
  const refused = { canEnable: false, confirmedIncrease: false };
  expect(await changeScreenshotSettings(db, 'owner', changes, refused)).toBe(
    'confirm_increase',
  );
  expect(
    await changeScreenshotSettings(
      db,
      'owner',
      { ...changes, enabled: true },
      refused,
    ),
  ).toBe('unavailable');
  expect(
    await changeScreenshotSettings(
      db,
      'owner',
      { ...initial, dailyLimit: 0 },
      refused,
    ),
  ).toBe('saved');
  expect(await getScreenshotSettings(db)).toMatchObject({
    enabled: false,
    dailyLimit: 0,
  });
  expect(await changeScreenshotSettings(db, 'owner', 'purge', refused)).toBe(
    'saved',
  );
  expect(await getScreenshotSettings(db)).toMatchObject({
    enabled: false,
    purgeToken: expect.any(String),
  });
  expect(
    await db
      .prepare(
        "SELECT action FROM audit_events WHERE user_id = 'owner' ORDER BY action",
      )
      .all(),
  ).toMatchObject({
    results: [
      { action: 'screenshots.purge_requested' },
      { action: 'screenshots.settings_updated' },
    ],
  });
});
