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
  _env: ScreenshotBindings,
): ScreenshotProvider | undefined {
  // Browser Run's Chromium egress policy must be verified before a provider is wired here.
  return undefined;
}

export function screenshotReadiness(env: ScreenshotBindings) {
  const browser = !!env.SCREENSHOT_BROWSER;
  const storage = !!env.SCREENSHOTS;
  const queue = !!env.SCREENSHOT_QUEUE;
  const provider = screenshotProvider(env);
  const state =
    !browser || !storage || !queue
      ? 'not_configured'
      : !provider
        ? 'security_verification_required'
        : 'ready';
  return { state, browser, storage, queue } as const;
}
