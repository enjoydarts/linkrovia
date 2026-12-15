import { describe, expect, it, vi } from 'vitest';
import { screenshotProfile } from '../../scripts/screenshot-profile.mjs';
import {
  screenshotProvider,
  screenshotReadiness,
} from '../../src/lib/server/screenshots/config';
import { screenshotPreferences } from '../../src/lib/server/screenshots/settings';
import {
  screenshotTarget,
  screenshotTargetHash,
} from '../../src/lib/server/screenshots/target';

const link = {
  destination_url: 'https://example.com/Case%2FPath',
  protection_mode: 'none',
  is_active: 1,
  domain_public: 1,
  starts_at: null,
  expires_at: null,
  deleted_at: null,
};
const hosts = new Set([
  'short.example.com',
  'admin.example.com',
  'app.account.workers.dev',
]);
const now = 1_800_000_000;

it('preserves path semantics and hashes the policy-versioned target', async () => {
  const target = screenshotTarget(link, now, hosts);
  expect(target.url?.href).toBe(link.destination_url);
  expect(await screenshotTargetHash(target.url!)).toMatch(/^[a-f0-9]{64}$/);
});

it('allows an unrelated public workers.dev destination', () => {
  const target = screenshotTarget(
    { ...link, destination_url: 'https://other-project.workers.dev/' },
    now,
    hosts,
  );
  expect(target.error).toBeUndefined();
  expect(target.url?.hostname).toBe('other-project.workers.dev');
});

it.each([
  'http://example.com/',
  'https://example.com:444/',
  'https://example.com/?',
  'https://example.com/#',
  'https://example.com/?query=secret',
  'https://user:password@example.com/',
  'https://example.com/%2574oken/',
  'https://example.com/reset/abcd',
  'https://example.com/api%2Dkey=secret',
  'https://127.0.0.1/',
  'https://[::1]/',
  'https://short.example.com./',
  'https://admin.example.com/',
  'https://app.account.workers.dev/',
])('rejects unsupported target %s', (destination_url) => {
  expect(
    screenshotTarget({ ...link, destination_url }, now, hosts).error,
  ).toBeDefined();
});

it.each([
  { protection_mode: 'password_one_time' },
  { deleted_at: now },
  { is_active: 0 },
  { domain_public: 0 },
  { expires_at: now },
  { starts_at: now + 1 },
])('rejects ineligible link %o', (change) => {
  expect(
    screenshotTarget({ ...link, ...change }, now, hosts).error,
  ).toBeDefined();
});

it('supports zero limits and rejects invalid or excessive limits', () => {
  const form = new FormData();
  form.set('dailyLimit', '0');
  form.set('monthlyLimit', '500');
  expect(screenshotPreferences(form)?.dailyLimit).toBe(0);
  for (const invalid of ['', '3.5', 'Infinity', '301', '-1']) {
    form.set('dailyLimit', invalid);
    expect(screenshotPreferences(form)).toBeNull();
  }
});

describe('optional infrastructure', () => {
  const env = {
    LINKROVIA_SCREENSHOTS_BUCKET: 'test-preview-r2',
    LINKROVIA_SCREENSHOTS_QUEUE: 'test-preview-jobs',
    LINKROVIA_SCREENSHOTS_DLQ: 'test-preview-dead',
  };
  it('does not require any resources for the default build', () => {
    expect(screenshotProfile({})).toBeNull();
    expect(screenshotReadiness({}).state).toBe('not_configured');
  });
  it('requires complete and distinct optional resources', () => {
    expect(() =>
      screenshotProfile({ ...env, LINKROVIA_SCREENSHOTS_DLQ: undefined }),
    ).toThrow();
    expect(() =>
      screenshotProfile({
        ...env,
        LINKROVIA_SCREENSHOTS_DLQ: env.LINKROVIA_SCREENSHOTS_QUEUE,
      }),
    ).toThrow();
    expect(screenshotProfile(env)?.queue).toBe(env.LINKROVIA_SCREENSHOTS_QUEUE);
  });
  it('uses Browser Run with bounded viewport screenshot options', async () => {
    const quickAction = vi.fn(async () => new Response('jpeg'));
    const bindings = {
      SCREENSHOT_BROWSER: { quickAction } as unknown as BrowserRun,
      SCREENSHOTS: {} as R2Bucket,
      SCREENSHOT_QUEUE: {} as Queue<{ jobId: string }>,
    };
    const provider = screenshotProvider(bindings);
    expect(provider).toBeDefined();
    const response = await provider!.capture(
      'https://example.com/',
      new AbortController().signal,
    );
    expect(response.status).toBe(200);
    expect(quickAction).toHaveBeenCalledWith('screenshot', {
      url: 'https://example.com/',
      viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
      gotoOptions: { waitUntil: 'domcontentloaded', timeout: 15_000 },
      waitForTimeout: 1_000,
      actionTimeout: 25_000,
      cacheTTL: 0,
      screenshotOptions: { type: 'jpeg', quality: 75, fullPage: false },
    });
    expect(screenshotReadiness(bindings).state).toBe('ready');
  });

  it('reports unavailable when an infrastructure binding is missing or unusable', () => {
    expect(
      screenshotReadiness({
        SCREENSHOT_BROWSER: {} as BrowserRun,
        SCREENSHOTS: {} as R2Bucket,
        SCREENSHOT_QUEUE: {} as Queue<{ jobId: string }>,
      }).state,
    ).toBe('not_configured');
  });
});
