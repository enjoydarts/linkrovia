export type ScreenshotMessage = { jobId: string };

export type ScreenshotBindings = {
  SCREENSHOT_BROWSER?: BrowserRun;
  SCREENSHOTS?: R2Bucket;
  SCREENSHOT_QUEUE?: Queue<ScreenshotMessage>;
};

export type ScreenshotEnv = ScreenshotBindings & { DB: D1Database };

export interface ScreenshotProvider {
  capture(url: string, signal: AbortSignal): Promise<Response>;
}

export function screenshotProvider(
  env: ScreenshotBindings,
): ScreenshotProvider | undefined {
  const browser = env.SCREENSHOT_BROWSER;
  if (!browser || typeof browser.quickAction !== 'function') return undefined;

  return {
    capture(url, signal) {
      signal.throwIfAborted();
      return browser.quickAction('screenshot', {
        url,
        viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
        gotoOptions: { waitUntil: 'domcontentloaded', timeout: 15_000 },
        waitForTimeout: 1_000,
        actionTimeout: 25_000,
        cacheTTL: 0,
        screenshotOptions: {
          type: 'jpeg',
          quality: 75,
          fullPage: false,
        },
      });
    },
  };
}

export function screenshotReadiness(env: ScreenshotBindings) {
  const browser = !!env.SCREENSHOT_BROWSER;
  const storage = !!env.SCREENSHOTS;
  const queue = !!env.SCREENSHOT_QUEUE;
  const provider = screenshotProvider(env);
  const state =
    !browser || !storage || !queue || !provider ? 'not_configured' : 'ready';
  return { state, browser, storage, queue } as const;
}
