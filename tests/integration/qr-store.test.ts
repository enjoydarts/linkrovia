import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { qrResponse } from '../../src/lib/server/links/qr-response';
import {
  ensureDefaultQr,
  getDefaultQr,
  qrLink,
} from '../../src/lib/server/links/qr-store';

let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });
  for (const name of [
    '0001_initial.sql',
    '0002_domain_connections.sql',
    '0006_backup.sql',
  ]) {
    const sql = await readFile(
      new URL('../../migrations/' + name, import.meta.url),
      'utf8',
    );
    await platform.env.DB.batch(
      unstable_splitSqlQuery(sql).map((statement) =>
        platform.env.DB.prepare(statement),
      ),
    );
  }
  await platform.env.DB.batch([
    platform.env.DB.prepare(
      "INSERT INTO domains(id,hostname,is_active,connection_status) VALUES('d','go.example.com',1,'active')",
    ),
    platform.env.DB.prepare(
      "INSERT INTO links(id,domain_id,slug,destination_url) VALUES('l','d','a','https://example.com')",
    ),
  ]);
}, 15000);
afterAll(async () => platform?.dispose());
it('creates one unpredictable stable default token under concurrency', async () => {
  const db = platform.env.DB;
  expect(await getDefaultQr(db, 'l')).toBeNull();
  const created = await Promise.all(
    Array.from({ length: 10 }, () => ensureDefaultQr(db, 'l')),
  );
  expect(created[0]?.token).toMatch(/^[a-f0-9]{64}$/);
  expect(new Set(created.map((item) => item?.token)).size).toBe(1);
  expect(await qrLink(db, 'l')).not.toBeNull();
  await db
    .prepare("UPDATE domains SET connection_status = 'draft' WHERE id = 'd'")
    .run();
  expect(await qrLink(db, 'l')).toBeNull();
  await db
    .prepare(
      "INSERT INTO links(id,domain_id,slug,destination_url) VALUES('draft','d','draft','https://example.com')",
    )
    .run();
  expect(await ensureDefaultQr(db, 'draft')).toBeNull();
});

it('only creates and serves demo QR images for editable links on the demo hostname', async () => {
  const db = platform.env.DB;
  const demo = { hostname: 'demo.linkrovia.com' };
  const origin = new URL(`https://${demo.hostname}`);
  await db.batch([
    db.prepare(`INSERT INTO domains (id, hostname, connection_status)
               VALUES ('demo', 'demo.linkrovia.com', 'active'),
                      ('other', 'other.example.com', 'active')`),
    db.prepare(`INSERT INTO links (id, domain_id, slug, destination_url, protection_mode)
               VALUES ('demo-sample-link-001', 'demo', 'sample', 'https://example.com', 'none'),
                      ('demo-guest-link-fixture', 'demo', 'guest', 'https://example.com', 'none'),
                      ('demo-sample-link-002', 'demo', 'protected', 'https://example.com', 'one_time'),
                      ('demo-sample-link-003', 'other', 'foreign', 'https://example.com', 'none'),
                      ('managed-demo-link', 'demo', 'managed', 'https://example.com', 'none')`),
  ]);

  expect(await ensureDefaultQr(db, 'managed-demo-link', demo)).toBeNull();
  expect(await getDefaultQr(db, 'managed-demo-link')).toBeNull();
  for (const id of [
    'demo-sample-link-002',
    'demo-sample-link-003',
    'managed-demo-link',
  ]) {
    expect(await ensureDefaultQr(db, id)).not.toBeNull();
    expect(await qrLink(db, id, demo)).toBeNull();
    expect(await ensureDefaultQr(db, id, demo)).toBeNull();
    expect(await qrResponse(db, id, origin, 'svg', demo)).toBeNull();
  }

  for (const id of ['demo-sample-link-001', 'demo-guest-link-fixture']) {
    const created = await ensureDefaultQr(db, id, demo);
    expect(created?.token).toMatch(/^[a-f0-9]{64}$/);
    expect(await ensureDefaultQr(db, id, demo)).toEqual(created);
    const svg = await qrResponse(db, id, origin, 'svg', demo);
    expect(svg?.headers.get('content-type')).toMatch(/^image\/svg\+xml/);
    expect(await svg?.text()).toContain('<svg');
    const png = await qrResponse(db, id, origin, 'png', demo);
    expect(png?.headers.get('content-type')).toBe('image/png');
    expect(
      new Uint8Array((await png?.arrayBuffer()) ?? new ArrayBuffer(0)).slice(
        0,
        8,
      ),
    ).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  }
});
