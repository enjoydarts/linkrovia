import type { Locale } from '$lib/i18n/locale';
import { countryCodes } from './country-codes';

export type SimulationField = 'userAgent' | 'country' | 'region' | 'language';

export interface SimulationPreset {
  value: string;
  label: string;
  aliases?: string;
}

const webKit = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const chromium = 'Chrome/131.0.0.0';
const windows = 'Windows NT 10.0; Win64; x64';
const mac = 'Macintosh; Intel Mac OS X 10_15_7';
const linux = 'X11; Linux x86_64';
const android = 'Linux; Android 10; K';
const iphone = 'iPhone; CPU iPhone OS 18_1 like Mac OS X';
const ipad = 'iPad; CPU OS 18_1 like Mac OS X';

function chrome(platform: string, browser = 'Safari/537.36') {
  return `Mozilla/5.0 (${platform}) ${webKit} ${chromium} ${browser}`;
}

function safari(platform: string, browser: string) {
  return `Mozilla/5.0 (${platform}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 ${browser}`;
}

function firefox(platform: string) {
  return `Mozilla/5.0 (${platform}; rv:132.0) Gecko/20100101 Firefox/132.0`;
}

// Representative strings for simulating visitor detection.
const userAgents: SimulationPreset[] = [
  { label: 'Chrome · Windows', value: chrome(windows) },
  {
    label: 'Edge · Windows',
    value: chrome(windows, 'Safari/537.36 Edg/131.0.0.0'),
  },
  { label: 'Firefox · Windows', value: firefox(windows) },
  { label: 'Chrome · macOS', value: chrome(mac) },
  { label: 'Safari · macOS', value: safari(mac, 'Safari/605.1.15') },
  { label: 'Firefox · macOS', value: firefox(mac) },
  { label: 'Chrome · Linux', value: chrome(linux) },
  { label: 'Firefox · Linux', value: firefox(linux) },
  {
    label: 'Safari · iPhone',
    value: safari(iphone, 'Mobile/15E148 Safari/604.1'),
    aliases: 'iOS',
  },
  {
    label: 'Safari · iPad',
    value: safari(ipad, 'Mobile/15E148 Safari/604.1'),
    aliases: 'iPadOS tablet',
  },
  {
    label: 'Chrome · iPhone',
    value: `Mozilla/5.0 (${iphone}) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1`,
    aliases: 'iOS',
  },
  {
    label: 'Chrome · Android (phone)',
    value: chrome(android, 'Mobile Safari/537.36'),
  },
  { label: 'Chrome · Android (tablet)', value: chrome(android) },
  {
    label: 'Firefox · Android',
    value:
      'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
  },
  {
    label: 'Samsung Internet · Android',
    value: chrome(
      'Linux; Android 14; SAMSUNG SM-S921B',
      'Mobile Safari/537.36 SamsungBrowser/27.0',
    ),
  },
];

const commonTags = [
  'ar-EG',
  'de-DE',
  'en-AU',
  'en-CA',
  'en-GB',
  'en-IN',
  'en-US',
  'es-419',
  'es-ES',
  'es-MX',
  'fr-CA',
  'fr-FR',
  'hi-IN',
  'id-ID',
  'it-IT',
  'ja-JP',
  'ko-KR',
  'pt-BR',
  'pt-PT',
  'ru-RU',
  'sr-Cyrl',
  'sr-Latn',
  'th-TH',
  'tr-TR',
  'vi-VN',
  'zh-CN',
  'zh-HK',
  'zh-TW',
  'zh-Hans',
  'zh-Hant',
];

export async function loadSimulationPresets(
  field: SimulationField,
  locale: Locale,
): Promise<SimulationPreset[]> {
  if (field === 'userAgent') return userAgents;

  let presets: SimulationPreset[];
  if (field === 'region') {
    const { default: english } =
      await import('./simulation-data/subdivisions-en.json');
    const names: Record<string, string> =
      locale === 'ja'
        ? (await import('./simulation-data/subdivisions-ja.json')).default
        : english;
    presets = Object.entries(english).map(([value, name]) => ({
      value,
      label: names[value] ?? name,
      aliases: name,
    }));
  } else {
    const type = field === 'country' ? 'region' : 'language';
    const localized = new Intl.DisplayNames([locale], {
      type,
      fallback: 'none',
    });
    const english = new Intl.DisplayNames(['en'], { type, fallback: 'none' });
    const named = (value: string, fallback: string): SimulationPreset => ({
      value,
      label: localized.of(value) ?? fallback,
      aliases: fallback,
    });

    if (field === 'country') {
      presets = countryCodes.map((value) =>
        named(value, english.of(value) ?? value),
      );
    } else {
      const { default: languages } =
        await import('./simulation-data/languages.json');
      presets = Object.entries(languages).flatMap(([value, label]) => {
        try {
          return [named(value, label)];
        } catch {
          // Some registered subtags are not supported as standalone tags by Intl.
          return [];
        }
      });
      presets.push(
        ...commonTags.map((value) => named(value, english.of(value) ?? value)),
      );
    }
  }

  const collator = new Intl.Collator(locale);
  return presets.sort((a, b) => collator.compare(a.label, b.label));
}

function searchText(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function searchSimulationPresets(
  presets: SimulationPreset[],
  query: string,
  country: string,
  limit: number,
) {
  const terms = searchText(query).trim().split(/\s+/).filter(Boolean);
  const codeQuery = terms.join(' ');
  const matches: { preset: SimulationPreset; priority: number }[] = [];
  for (const preset of presets) {
    if (country && !preset.value.startsWith(`${country}-`)) continue;
    if (!terms.length) {
      matches.push({ preset, priority: 0 });
      if (matches.length > limit) break;
      continue;
    }
    const code = preset.value.toLowerCase();
    const name = searchText(preset.label);
    const searchable = `${code} ${name} ${searchText(preset.aliases ?? '')}`;
    if (!terms.every((term) => searchable.includes(term))) continue;

    const priority =
      code === codeQuery || name === codeQuery
        ? 0
        : code.startsWith(codeQuery) || name.startsWith(codeQuery)
          ? 1
          : 2;
    matches.push({ preset, priority });
  }
  if (terms.length) matches.sort((a, b) => a.priority - b.priority);

  return {
    options: matches.slice(0, limit).map(({ preset }) => preset),
    more: matches.length > limit,
  };
}
