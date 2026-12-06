import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import {
  applyLinkUtm,
  parseLinkUtmInput,
  saveLinkUtm,
} from '../../src/lib/server/utm/link-settings';

import { utmKeys } from '../../src/lib/server/utm';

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
    ).toEqual(expect.any(Number));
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
      ).toBeNull();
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

it('snapshots template values, preserves other destinations, and rejects stale writes', async () => {
  const db = platform.env.DB;
  const id = 'utm-api-link';
  const ruleId = 'rule-a';
  const templateId = 'newsletter';
  await db.batch([
    db.prepare(
      "INSERT INTO users (id, email, password_hash, role) VALUES ('owner','owner@example.com','','owner')",
    ),
    db
      .prepare(
        "INSERT INTO links (id, domain_id, slug, destination_url, updated_at, utm_config_json) VALUES (?, 'demo', 'utm-api', 'https://example.com/', 1, ?)",
      )
      .bind(id, utm),
    db
      .prepare(
        "INSERT INTO redirect_rules (id, link_id, rule_type, rule_value, destination_url, priority) VALUES (?, ?, 'country', 'JP', 'https://example.com/jp', 0)",
      )
      .bind(ruleId, id),
    db
      .prepare(
        "INSERT INTO utm_templates (id, name, values_json) VALUES (?, 'Newsletter', ?)",
      )
      .bind(
        templateId,
        JSON.stringify({ utm_medium: 'email', utm_source: 'template' }),
      ),
  ]);
  const write = (body: unknown) => {
    const input = parseLinkUtmInput(body);
    if (!input) throw new Error('Invalid UTM test input');
    return applyLinkUtm(db, id, 'owner', input);
  };
  await expect(write({ updatedAt: 1, ruleId: 'missing' })).resolves.toEqual({
    code: 'invalid_rule',
  });
  await expect(
    write({ updatedAt: 1, ruleId, templateId: 'missing' }),
  ).resolves.toEqual({ code: 'template_not_found' });
  const saved = await write({
    updatedAt: 1,
    ruleId,
    templateId,
    values: { source: 'override' },
  });
  expect(saved).toEqual({
    id,
    updatedAt: expect.any(Number),
    utmConfig: {
      default: { utm_source: 'newsletter' },
      rules: { [ruleId]: { utm_medium: 'email', utm_source: 'override' } },
    },
  });
  if ('code' in saved) throw new Error('Could not save UTM');
  await db
    .prepare('DELETE FROM utm_templates WHERE id = ?')
    .bind(templateId)
    .run();
  await expect(write({ updatedAt: 1, ruleId })).resolves.toEqual({
    code: 'stale_link',
  });
  await expect(
    db
      .prepare('SELECT utm_config_json FROM links WHERE id = ?')
      .bind(id)
      .first('utm_config_json'),
  ).resolves.toBe(JSON.stringify(saved.utmConfig));
  const cleared = await write({ updatedAt: saved.updatedAt, ruleId });
  expect(cleared).toMatchObject({
    id,
    utmConfig: { default: { utm_source: 'newsletter' } },
  });
  expect(cleared.utmConfig).not.toHaveProperty('rules');
  await expect(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM audit_events WHERE user_id = 'owner' AND entity_id = ? AND action = 'link.updated'",
      )
      .bind(id)
      .first('count'),
  ).resolves.toBe(2);
});

it('prunes orphaned UTM rule settings and retains live destinations', async () => {
  const db = platform.env.DB;
  const id = 'utm-orphaned-link';
  const orphanSettings = Object.fromEntries(
    Array.from({ length: 19 }, (_, index) => [
      `removed-${index}`,
      { utm_source: 'orphan' },
    ]),
  );
  await db.batch([
    db.prepare(
      "INSERT OR IGNORE INTO users (id, email, password_hash, role) VALUES ('owner','owner@example.com','','owner')",
    ),
    db
      .prepare(
        "INSERT INTO links (id, domain_id, slug, destination_url, updated_at, utm_config_json) VALUES (?, 'demo', 'utm-orphans', 'https://example.com/', 1, ?)",
      )
      .bind(
        id,
        JSON.stringify({
          default: { utm_source: 'original' },
          rules: { ...orphanSettings, 'keep-utm': { utm_source: 'live' } },
        }),
      ),
    ...['keep-utm', 'add-utm'].map((ruleId) =>
      db
        .prepare(
          "INSERT INTO redirect_rules (id, link_id, rule_type, rule_value, destination_url, priority) VALUES (?, ?, 'country', 'JP', 'https://example.com/jp', 0)",
        )
        .bind(ruleId, id),
    ),
  ]);

  await expect(
    applyLinkUtm(db, id, 'owner', {
      updatedAt: 1,
      ruleId: 'add-utm',
      templateId: null,
      values: { utm_medium: 'email' },
    }),
  ).resolves.toEqual({
    id,
    updatedAt: expect.any(Number),
    utmConfig: {
      default: { utm_source: 'original' },
      rules: {
        'keep-utm': { utm_source: 'live' },
        'add-utm': { utm_medium: 'email' },
      },
    },
  });
});

it('rejects a UTM update that would exceed the redirect reader limit', async () => {
  const db = platform.env.DB;
  const id = 'utm-oversize-link';
  const values = Object.fromEntries(
    utmKeys.map((key) => [key, '"'.repeat(256)]),
  );
  const rules = Object.fromEntries(
    Array.from({ length: 13 }, (_, index) => [`long-${index}`, values]),
  );
  const existing = JSON.stringify({ rules });
  expect(existing.length).toBeLessThan(65_536);
  expect(JSON.stringify({ default: values, rules }).length).toBeGreaterThan(
    65_536,
  );

  await db.batch([
    db.prepare(
      "INSERT OR IGNORE INTO users (id, email, password_hash, role) VALUES ('owner','owner@example.com','','owner')",
    ),
    db
      .prepare(
        "INSERT INTO links (id, domain_id, slug, destination_url, updated_at, utm_config_json) VALUES (?, 'demo', 'utm-oversize', 'https://example.com/', 1, ?)",
      )
      .bind(id, existing),
    ...Object.keys(rules).map((ruleId) =>
      db
        .prepare(
          "INSERT INTO redirect_rules (id, link_id, rule_type, rule_value, destination_url, priority) VALUES (?, ?, 'country', 'JP', 'https://example.com/jp', 0)",
        )
        .bind(ruleId, id),
    ),
  ]);

  await expect(
    applyLinkUtm(db, id, 'owner', {
      updatedAt: 1,
      ruleId: null,
      templateId: null,
      values,
    }),
  ).resolves.toEqual({ code: 'utm_config_too_large' });
  await expect(
    db
      .prepare('SELECT updated_at, utm_config_json FROM links WHERE id = ?')
      .bind(id)
      .first(),
  ).resolves.toEqual({ updated_at: 1, utm_config_json: existing });
});
