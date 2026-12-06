import { afterEach, expect, it, vi } from 'vitest';
import { canReadPageMetadata } from '../../src/lib/server/links/page-metadata';

vi.mock('$app/env', () => ({ dev: false }));

const https = new URL('https://links.example.com/admin/links/new');
const marker = { LINKROVIA_PUBLIC_FETCH_HOSTED: '1' };

afterEach(() => vi.unstubAllGlobals());

it('requires both the deployment marker and the public fetch flag', () => {
  vi.stubGlobal('Cloudflare', {
    compatibilityFlags: { global_fetch_strictly_public: true },
  });
  expect(canReadPageMetadata(https, {})).toBe(false);
  expect(canReadPageMetadata(https, marker)).toBe(true);

  vi.stubGlobal('Cloudflare', { compatibilityFlags: {} });
  expect(canReadPageMetadata(https, marker)).toBe(false);
  vi.stubGlobal('Cloudflare', undefined);
  expect(canReadPageMetadata(https, marker)).toBe(false);
});

it('requires the link form to run on a public HTTPS hostname', () => {
  vi.stubGlobal('Cloudflare', {
    compatibilityFlags: { global_fetch_strictly_public: true },
  });
  expect(canReadPageMetadata(new URL('http://links.example.com'), marker)).toBe(
    false,
  );
  expect(canReadPageMetadata(new URL('https://localhost'), marker)).toBe(false);
});
