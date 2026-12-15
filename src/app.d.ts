import type { getSession } from '$lib/server/auth/session';
import type { Locale } from '$lib/i18n/locale';
import type { ScreenshotBindings } from '$lib/server/screenshots/config';

declare global {
  namespace App {
    interface Locals {
      env: Omit<Env, 'CLICKS' | 'ANALYTICS_SQL' | 'AI'> &
        Partial<Pick<Env, 'CLICKS' | 'ANALYTICS_SQL' | 'AI'>> &
        ScreenshotBindings & {
          LINKROVIA_CLICKS_DATASET?: string;
          LINKROVIA_DEMO_MODE?: string;
          LINKROVIA_PUBLIC_FETCH_HOSTED?: string;
          PAGE_METADATA?: Fetcher;
        };
      demoGuest?: boolean;
      locale: Locale;
      session: Awaited<ReturnType<typeof getSession>>;
    }
  }
}

export {};
