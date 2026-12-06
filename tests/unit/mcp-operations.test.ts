import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it, vi } from 'vitest';
import type { ApiKeyScope } from '../../src/lib/server/auth/api-keys';
import { registerMcpTools } from '../../src/lib/server/mcp/tools';

const { deleteLink, setRules, downloadPng, audit } = vi.hoisted(() => ({
  deleteLink: vi.fn(),
  setRules: vi.fn(),
  downloadPng: vi.fn(),
  audit: vi.fn(),
}));

// Vitest does not resolve SvelteKit's runtime aliases for the REST handlers.
vi.mock('../../src/routes/api/v1/links/+server', () => ({
  GET: vi.fn(),
  POST: vi.fn(),
}));
vi.mock('../../src/routes/api/v1/links/[id]/+server', () => ({
  GET: vi.fn(),
  PATCH: vi.fn(),
  DELETE: deleteLink,
}));
vi.mock('../../src/routes/api/v1/links/[id]/analytics/+server', () => ({
  GET: vi.fn(),
}));
vi.mock('../../src/routes/api/v1/links/[id]/simulate/+server', () => ({
  POST: vi.fn(),
}));
vi.mock('../../src/routes/api/v1/utm/templates/+server', () => ({
  POST: vi.fn(),
}));
vi.mock('../../src/routes/api/v1/links/[id]/rules/+server', () => ({
  PUT: setRules,
}));
vi.mock('../../src/routes/api/v1/links/[id]/qr.png/+server', () => ({
  GET: downloadPng,
}));

const url = new URL('https://example.test/mcp');
const authorization = 'Bearer test-api-key';
const readOnly: ApiKeyScope[] = ['mcp:connect', 'links:read', 'analytics:read'];
const write: ApiKeyScope[] = [...readOnly, 'links:write', 'conversions:manage'];

async function rpc(
  method: string,
  scopes: ApiKeyScope[],
  role: 'owner' | 'admin',
  params?: object,
) {
  const db = {
    prepare() {
      return {
        bind(...args: unknown[]) {
          audit(...args);
          return { run: async () => ({ success: true }) };
        },
      };
    },
  } as unknown as D1Database;
  const request = new Request(url, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      authorization,
      'content-type': 'application/json',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'Linkrovia', version: '1.0.0' });
    registerMcpTools(
      server,
      {
        url,
        request,
        locals: { env: { DB: db }, session: {} },
      } as RequestEvent,
      db,
      { id: 'key-id', userId: 'user-id', role, scopes },
    );
    return server;
  });
  const response = await handler.fetch(request);
  expect(response.status).toBe(200);
  if (response.headers.get('content-type')?.includes('application/json'))
    return response.json();
  const body = await response.text();
  const data = body.split('\n').find((line) => line.startsWith('data: '));
  return JSON.parse(data!.slice(6));
}

function call(name: string, args: object, scopes = write) {
  return rpc('tools/call', scopes, 'owner', { name, arguments: args });
}

describe('MCP link operations', () => {
  it('advertises only authorized operations and marks destructive tools', async () => {
    const owner = await rpc('tools/list', write, 'owner');
    const admin = await rpc('tools/list', write, 'admin');
    const reader = await rpc('tools/list', readOnly, 'owner');
    expect(owner.result.tools).toContainEqual(
      expect.objectContaining({ name: 'set_link_conversion_tracking' }),
    );
    expect(admin.result.tools).not.toContainEqual(
      expect.objectContaining({ name: 'set_link_conversion_tracking' }),
    );
    expect(reader.result.tools).toContainEqual(
      expect.objectContaining({
        name: 'get_link_conversion_tracking',
        annotations: expect.objectContaining({ readOnlyHint: true }),
      }),
    );
    expect(reader.result.tools).not.toContainEqual(
      expect.objectContaining({ name: 'delete_link' }),
    );
    expect(owner.result.tools).toContainEqual(
      expect.objectContaining({
        name: 'delete_link',
        annotations: expect.objectContaining({
          readOnlyHint: false,
          destructiveHint: true,
        }),
      }),
    );
  });

  it('uses the authorized link deletion and reports a 204 result', async () => {
    deleteLink.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const result = await call('delete_link', { id: 'link-id', updatedAt: 42 });
    expect(result.result.structuredContent).toEqual({ success: true });
    const [event] = deleteLink.mock.lastCall!;
    expect(event.request.method).toBe('DELETE');
    expect(event.request.headers.get('authorization')).toBe(authorization);
    expect(event.locals.session).toBeNull();
    expect(event.url.pathname).toBe('/api/v1/links/link-id');
    expect(event.url.searchParams.get('updatedAt')).toBe('42');
    expect(audit).toHaveBeenCalledWith(
      expect.any(String),
      'user-id',
      'delete_link',
      JSON.stringify({ apiKeyId: 'key-id' }),
    );
  });

  it('preserves rule IDs and returns REST conflict details', async () => {
    setRules.mockResolvedValueOnce(
      Response.json({ code: 'stale_link' }, { status: 409 }),
    );
    const rules = [
      {
        id: 'rule-id',
        conditions: [{ type: 'country', operator: 'eq', value: 'JP' }],
        priority: 0,
        destinationUrl: 'https://example.org/jp',
      },
    ];
    const result = await call('set_link_rules', {
      id: 'link-id',
      updatedAt: 42,
      rules,
    });
    expect(result.result).toMatchObject({
      isError: true,
      structuredContent: { status: 409, code: 'stale_link' },
    });
    const [event] = setRules.mock.lastCall!;
    expect(event.request.method).toBe('PUT');
    expect(await event.request.json()).toEqual({ updatedAt: 42, rules });
  });

  it('serves a saved PNG using MCP image content', async () => {
    downloadPng.mockResolvedValueOnce(
      new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { 'content-type': 'image/png' },
      }),
    );
    const result = await call(
      'download_link_qr_png',
      { id: 'link-id' },
      readOnly,
    );
    expect(result.result.content).toEqual([
      { type: 'image', mimeType: 'image/png', data: 'iVBORw==' },
    ]);
    expect(downloadPng.mock.lastCall![0].url.pathname).toBe(
      '/api/v1/links/link-id/qr.png',
    );
  });
});
