import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import {
  createProtectionTrial,
  getProtectionTrial,
} from '../../src/lib/server/demo/protection-trial';
import { setLinkProtection } from '../../src/lib/server/links/protection';
import { getLink, listLinks } from '../../src/lib/server/links/store';

const host = 'demo.linkrovia.com';
const sourceId = 'demo-sample-link-001';
const expiryStamp = 1_800_000_000;

let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;

beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });
  const db = platform.env.DB;
  for (const name of [
    '0001_initial.sql',
    '0002_domain_connections.sql',
    '0004_link_protection.sql',
    '0006_backup.sql',
  ]) {
    const text = await readFile(
      new URL('../../migrations/' + name, import.meta.url),
      'utf8',
    );
    await db.batch(unstable_splitSqlQuery(text).map((sql) => db.prepare(sql)));
  }
  await db.batch([
    db
      .prepare(
        "INSERT INTO domains (id, hostname, is_active, connection_status) VALUES ('demo', ?, 1, 'active')",
      )
      .bind(host),
    db
      .prepare(
        "INSERT INTO links (id, domain_id, slug, destination_url, redirect_type, updated_at) VALUES (?, 'demo', 'sample', 'https://example.org/docs', 301, ?)",
      )
      .bind(sourceId, expiryStamp),
  ]);
}, 15000);
afterAll(async () => platform?.dispose());

function visitor(hostname = host) {
  const cookies = new Map<string, string>();
  return {
    url: new URL(`https://${hostname}/admin/links/${sourceId}/protection`),
    cookies: {
      get: (key: string) => cookies.get(key),
      set: (key: string, value: string) => cookies.set(key, value),
    },
  };
}

it('isolates a real protection trial from the shared link and other visitors', async () => {
  const db = platform.env.DB;
  const first = visitor();
  const other = visitor();
  expect(
    await createProtectionTrial(
      visitor('other.example.com'),
      db,
      sourceId,
      expiryStamp,
    ),
  ).toBeNull();
  expect(
    await createProtectionTrial(first, db, sourceId, expiryStamp - 1),
  ).toBeNull();
  expect(await getProtectionTrial(first, db, sourceId)).toBeNull();

  const trial = await createProtectionTrial(first, db, sourceId, expiryStamp);
  expect(trial).toMatchObject({
    hostname: host,
    destinationUrl: 'https://example.org/docs',
    redirectType: 302,
    protectionMode: 'none',
  });
  if (!trial) throw new Error('Trial link missing');
  expect(await getProtectionTrial(first, db, sourceId)).toMatchObject({
    id: trial.id,
    slug: trial.slug,
  });
  expect(await getProtectionTrial(other, db, sourceId)).toBeNull();
  expect(await getLink(db, trial.id, { unprotectedOnly: true })).toBeNull();
  expect(
    (await listLinks(db, { unprotectedOnly: true })).links.map(
      (link) => link.id,
    ),
  ).toEqual([sourceId]);

  expect(
    await setLinkProtection(
      db,
      null,
      trial.id,
      trial.updatedAt,
      'one_time',
      '',
    ),
  ).toEqual({ ok: true });
  expect(await getProtectionTrial(first, db, sourceId)).toMatchObject({
    id: trial.id,
    protectionMode: 'one_time',
  });
  expect(await getLink(db, sourceId)).toMatchObject({
    protectionMode: 'none',
    redirectType: 301,
    updatedAt: expiryStamp,
  });

  await db
    .prepare('UPDATE links SET expires_at = unixepoch() - 1 WHERE id = ?')
    .bind(trial.id)
    .run();
  expect(await getProtectionTrial(first, db, sourceId)).toBeNull();
  const renewed = await createProtectionTrial(first, db, sourceId, expiryStamp);
  expect(renewed).toMatchObject({ id: trial.id, protectionMode: 'none' });
  expect(renewed?.slug).not.toBe(trial.slug);
});
