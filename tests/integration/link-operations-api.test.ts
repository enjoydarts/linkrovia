import { readFile, readdir } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { createApiKey } from '../../src/lib/server/auth/api-keys';
import { getLink } from '../../src/lib/server/links/store';
import { GET as health } from '../../src/routes/api/v1/links/[id]/health/+server';
import {
  GET as getRules,
  PUT as putRules,
} from '../../src/routes/api/v1/links/[id]/rules/+server';

import type { rulesRepresentation } from '../../src/routes/api/v1/links/representation';

// Vitest runs outside the SvelteKit Vite plugin.
vi.mock(
  '$lib/server/auth/api-keys',
  () => import('../../src/lib/server/auth/api-keys'),
);
vi.mock(
  '$lib/server/links/api-input',
  () => import('../../src/lib/server/links/api-input'),
);
vi.mock(
  '$lib/server/links/guardian',
  () => import('../../src/lib/server/links/guardian'),
);
vi.mock(
  '$lib/server/links/store',
  () => import('../../src/lib/server/links/store'),
);
vi.mock(
  '$lib/server/security/rate-limit',
  () => import('../../src/lib/server/security/rate-limit'),
);
vi.mock(
  '$lib/server/security/url-policy',
  () => import('../../src/lib/server/security/url-policy'),
);
vi.mock(
  '$lib/server/targeting',
  () => import('../../src/lib/server/targeting'),
);
vi.mock('$lib/server/utm', () => import('../../src/lib/server/utm'));
vi.mock('$lib/server/links/form', () => ({ shortUrl: vi.fn() }));

let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
let db: D1Database;
let reader: NonNullable<Awaited<ReturnType<typeof createApiKey>>>;
let writer: typeof reader;

beforeAll(async () => {
  platform = await getPlatformProxy<{ DB: D1Database }>({
    configPath: 'wrangler.local.jsonc',
    persist: false,
  });
  db = platform.env.DB;
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).sort()) {
    const sql = await readFile(new URL(name, migrations), 'utf8');
    await db.batch(
      unstable_splitSqlQuery(sql).map((query) => db.prepare(query)),
    );
  }
  await db.batch([
    db.prepare(
      "INSERT INTO users (id, email, password_hash, role) VALUES ('owner', 'owner@example.org', 'hash', 'owner')",
    ),
    db.prepare(
      "INSERT INTO domains (id, hostname, is_primary, connection_status) VALUES ('domain', 'go.example.org', 1, 'active')",
    ),
    db
      .prepare(
        `INSERT INTO links (id, domain_id, slug, destination_url, utm_config_json)
      VALUES ('link', 'domain', 'loop', 'https://go.example.org/loop', ?),
        ('other', 'domain', 'other', 'https://example.org/', NULL)`,
      )
      .bind(
        JSON.stringify({
          rules: {
            keep: { utm_source: 'retained' },
            remove: { utm_source: 'deleted' },
          },
        }),
      ),
    db.prepare(`INSERT INTO redirect_rules (id, link_id, rule_type, rule_value, destination_url, priority) VALUES
      ('keep', 'link', 'country', 'JP', 'https://example.org/jp', 0),
      ('remove', 'link', 'country', 'US', 'https://example.org/us', 1),
      ('foreign', 'other', 'country', 'AU', 'https://example.org/au', 0)`),
  ]);

  const readKey = await createApiKey(db, 'owner', {
    name: 'Read key',
    scopes: ['links:read'],
  });
  const writeKey = await createApiKey(db, 'owner', {
    name: 'Write key',
    scopes: ['links:write'],
  });
  if (!readKey || !writeKey)
    throw new Error('Failed to create fixture API keys.');
  reader = readKey;
  writer = writeKey;
});

afterAll(async () => platform?.dispose());

type OperationEvents = {
  rules: Parameters<typeof getRules>[0];
  health: Parameters<typeof health>[0];
};

type RuleResponse = {
  id: string;
  updatedAt: number;
  rules: ReturnType<typeof rulesRepresentation>;
};

function event<Operation extends keyof OperationEvents>(
  operation: Operation,
  {
    token,
    body,
    id = 'link',
    limit = async () => ({ success: true }),
  }: {
    token?: string;
    body?: unknown;
    id?: string;
    limit?: (input: { key: string }) => Promise<{ success: boolean }>;
  } = {},
) {
  const url = new URL(`https://go.example.org/api/v1/links/${id}/${operation}`);
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return {
    params: { id },
    url,
    route: { id: `/api/v1/links/[id]/${operation}` },
    request: new Request(url, {
      method: body === undefined ? 'GET' : 'PUT',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    locals: { env: { DB: db, AUTH_LIMIT: { limit } } },
    getClientAddress: () => '127.0.0.1',
  } as unknown as OperationEvents[Operation];
}

it('replaces rules with stable IDs and preserves UTM on retained rules', async () => {
  const response = await getRules(event('rules', { token: reader.token }));
  expect(response.status).toBe(200);
  const before = (await response.json()) as RuleResponse;
  expect(before.rules.map((rule) => rule.id)).toEqual(['keep', 'remove']);
  const keep = {
    ...before.rules[0],
    destinationUrl: 'https://example.org/updated',
  };
  const newRule = { ...before.rules[1], id: null };
  const body = { updatedAt: before.updatedAt, rules: [keep, newRule] };

  expect(
    (await putRules(event('rules', { token: reader.token, body }))).status,
  ).toBe(403);
  for (const rules of [[keep, keep], [{ ...keep, id: 'foreign' }]]) {
    const invalid = await putRules(
      event('rules', { token: writer.token, body: { ...body, rules } }),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'invalid_input' });
  }

  const saved = await putRules(event('rules', { token: writer.token, body }));
  expect(saved.status).toBe(200);
  const after = (await saved.json()) as RuleResponse;
  expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
  expect(after.rules[0]).toMatchObject(keep);
  expect(after.rules[1].id).not.toBe('remove');
  expect(JSON.parse((await getLink(db, 'link'))!.utmConfigJson!)).toEqual({
    rules: { keep: { utm_source: 'retained' } },
  });

  const stale = await putRules(event('rules', { token: writer.token, body }));
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: 'stale_link' });
  expect(
    await (await getRules(event('rules', { token: reader.token }))).json(),
  ).toEqual(after);
});

it('checks only saved links and uses a per-key health limit', async () => {
  expect((await health(event('health'))).status).toBe(401);
  expect((await health(event('health', { token: writer.token }))).status).toBe(
    403,
  );
  expect(
    (await health(event('health', { token: reader.token, id: 'absent' })))
      .status,
  ).toBe(404);
  const limit = vi.fn(async () => ({ success: false }));
  const blocked = await health(event('health', { token: reader.token, limit }));
  expect(blocked.status).toBe(429);
  expect(limit).toHaveBeenCalledWith({
    key: `linkrovia:api:${reader.id}:GET:/api/v1/links/[id]/health`,
  });

  const response = await health(event('health', { token: reader.token }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    id: 'link',
    result: { status: 'loop', dns: null },
  });
});
