import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { saveLinkUtm } from '../../src/routes/admin/links/[id]/utm/state.server';

let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
const demo = { hostname: 'demo.example.org' };
const utm = JSON.stringify({ default: { utm_source: 'newsletter' } });

beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });
  const db = platform.env.DB;
  for (const name of [
    '0001_initial.sql',
    '0002_domain_connections.sql',
    '0006_backup.sql',
  ]) {
    const sql = await readFile(
      new URL('../../migrations/' + name, import.meta.url),
      'utf8',
    );
    await db.batch(
      unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)),
    );
  }
  await db.batch([
    db.prepare(`INSERT INTO domains (id, hostname, connection_status)
      VALUES ('demo', 'demo.example.org', 'active'), ('other', 'other.example.org', 'active')`),
    db.prepare(`INSERT INTO links (id, domain_id, slug, destination_url, protection_mode, updated_at)
      VALUES ('demo-sample-link-001', 'demo', 'sample', 'https://example.com/', 'none', 1),
             ('demo-guest-link-002', 'demo', 'protected', 'https://example.com/', 'one_time', 1),
             ('normal-link', 'demo', 'normal', 'https://example.com/', 'none', 1),
             ('demo-sample-link-003', 'other', 'other', 'https://example.com/', 'none', 1)`),
  ]);
}, 15_000);

afterAll(async () => platform?.dispose());

describe('link UTM settings for public demo guests', () => {
  it('saves UTM settings for a shared demo link', async () => {
    const db = platform.env.DB;
    const id = 'demo-sample-link-001';
    expect(
      await saveLinkUtm(db, {
        id,
        expected: 1,
        json: utm,
        actorId: null,
        demo,
      }),
    ).toBe(true);
    const saved = await db
      .prepare('SELECT utm_config_json FROM links WHERE id = ?')
      .bind(id)
      .first();
    expect(saved).toEqual({ utm_config_json: utm });
  });

  it.each(['demo-guest-link-002', 'normal-link', 'demo-sample-link-003'])(
    'leaves %s outside guest editing scope',
    async (id) => {
      const db = platform.env.DB;
      expect(
        await saveLinkUtm(db, {
          id,
          expected: 1,
          json: utm,
          actorId: null,
          demo,
        }),
      ).toBe(false);
      const saved = await db
        .prepare('SELECT utm_config_json FROM links WHERE id = ?')
        .bind(id)
        .first();
      expect(saved).toEqual({ utm_config_json: null });
      const audit = await db
        .prepare(
          'SELECT COUNT(*) AS count FROM audit_events WHERE entity_id = ?',
        )
        .bind(id)
        .first();
      expect(audit).toEqual({ count: 0 });
    },
  );
});
