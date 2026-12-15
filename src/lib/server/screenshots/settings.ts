import { uuidV7 } from '../auth/crypto';

export const screenshotLimits = { daily: 300, monthly: 5_000 } as const;

const defaults = {
  enabled: false,
  autoCapture: false,
  listThumbnails: false,
  dailyLimit: 30,
  monthlyLimit: 500,
  epoch: '',
  purgeToken: null as string | null,
};

export type ScreenshotSettings = typeof defaults;
export type ScreenshotPreferences = Omit<
  ScreenshotSettings,
  'epoch' | 'purgeToken'
>;

function validLimit(value: unknown, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

function parseSettings(value: string | null): ScreenshotSettings {
  let data: Partial<ScreenshotSettings>;
  try {
    data = JSON.parse(value ?? '{}') ?? {};
  } catch {
    return defaults;
  }
  const purgeToken =
    typeof data.purgeToken === 'string' ? data.purgeToken : null;
  return {
    enabled: data.enabled === true && !purgeToken,
    autoCapture: data.autoCapture === true,
    listThumbnails: data.listThumbnails === true,
    dailyLimit: validLimit(data.dailyLimit, screenshotLimits.daily)
      ? data.dailyLimit
      : defaults.dailyLimit,
    monthlyLimit: validLimit(data.monthlyLimit, screenshotLimits.monthly)
      ? data.monthlyLimit
      : defaults.monthlyLimit,
    epoch: typeof data.epoch === 'string' ? data.epoch : '',
    purgeToken,
  };
}

function readSetting(db: D1Database) {
  return db
    .prepare("SELECT json_value FROM app_settings WHERE key = 'screenshots'")
    .first<string>('json_value');
}

export async function getScreenshotSettings(db: D1Database) {
  return parseSettings(await readSetting(db));
}

export function screenshotPreferences(
  form: FormData | URLSearchParams,
): ScreenshotPreferences | null {
  const readLimit = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' && /^\d+$/.test(value)
      ? Number(value)
      : NaN;
  };
  const dailyLimit = readLimit('dailyLimit');
  const monthlyLimit = readLimit('monthlyLimit');
  if (
    !validLimit(dailyLimit, screenshotLimits.daily) ||
    !validLimit(monthlyLimit, screenshotLimits.monthly)
  )
    return null;
  return {
    enabled: form.get('enabled') === 'on',
    autoCapture: form.get('autoCapture') === 'on',
    listThumbnails: form.get('listThumbnails') === 'on',
    dailyLimit,
    monthlyLimit,
  };
}

export async function changeScreenshotSettings(
  db: D1Database,
  actorId: string,
  change: ScreenshotPreferences | 'purge',
  {
    canEnable,
    confirmedIncrease,
  }: { canEnable: boolean; confirmedIncrease: boolean },
) {
  const previous = await readSetting(db);
  const current = parseSettings(previous);
  let next: ScreenshotSettings;
  if (change === 'purge') {
    if (current.purgeToken) return 'saved';
    const epoch = uuidV7();
    next = { ...current, enabled: false, epoch, purgeToken: epoch };
  } else {
    if (change.enabled && (!canEnable || current.purgeToken))
      return 'unavailable';
    if (
      (change.dailyLimit > current.dailyLimit ||
        change.monthlyLimit > current.monthlyLimit) &&
      !confirmedIncrease
    )
      return 'confirm_increase';
    const epoch = current.enabled === change.enabled ? current.epoch : uuidV7();
    next = { ...current, ...change, epoch };
  }
  const [result] = await db.batch([
    db
      .prepare(
        `INSERT INTO app_settings (key, json_value)
      SELECT 'screenshots', ?
      WHERE ? IS (SELECT json_value FROM app_settings WHERE key = 'screenshots')
      ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value, updated_at = unixepoch()`,
      )
      .bind(JSON.stringify(next), previous),
    db
      .prepare(
        `INSERT INTO audit_events (id, user_id, action, entity_type)
      SELECT ?, ?, ?, 'integration' WHERE changes() = 1`,
      )
      .bind(
        uuidV7(),
        actorId,
        change === 'purge'
          ? 'screenshots.purge_requested'
          : 'screenshots.settings_updated',
      ),
  ]);
  return result.meta.changes === 1 ? 'saved' : 'conflict';
}
