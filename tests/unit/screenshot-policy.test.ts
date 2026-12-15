import { describe, expect, it } from 'vitest';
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
const hosts = new Set(['short.example.com', 'admin.example.com']);
const now = 1_800_000_000;

it('preserves path semantics and hashes the policy-versioned target', async () => {
  const target = screenshotTarget(link, now, hosts);
  expect(target.url?.href).toBe(link.destination_url);
  expect(await screenshotTargetHash(target.url!)).toMatch(/^[a-f0-9]{64}$/);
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
  it('keeps the provider unavailable even when bindings exist', () => {
    const bindings = {
      SCREENSHOT_BROWSER: {
        quickAction: () => {
          throw new Error('unexpected browser call');
        },
      } as unknown as BrowserRun,
      SCREENSHOTS: {} as R2Bucket,
      SCREENSHOT_QUEUE: {} as Queue<{ jobId: string }>,
    };
    expect(screenshotReadiness(bindings).state).toBe(
      'security_verification_required',
    );
    expect(screenshotProvider(bindings)).toBeUndefined();
  });
});
