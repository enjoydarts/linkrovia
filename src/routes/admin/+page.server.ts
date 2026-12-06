import { dev } from '$app/env';
import { Temporal } from '@js-temporal/polyfill';
import { requireDemoView } from '$lib/server/demo/view';
import { CloudflareAnalyticsRepository } from '$lib/server/analytics/cloudflare';
import { demoAnalyticsRepository } from '$lib/server/analytics/demo';
import { MockAnalyticsRepository } from '$lib/server/analytics/mock';
import type {
  AnalyticsDimension,
  BreakdownResult,
} from '$lib/server/analytics/repository';
import { shortUrl, effectiveTimeZone } from '$lib/server/links/form';
import { getLink, listLinks } from '$lib/server/links/store';
import { parseDestinationUrl } from '$lib/server/security/url-policy';
import {
  loadAnalyticsReport,
  parseAnalyticsQuery,
  type AnalyticsReport,
} from '$lib/server/analytics/report';
import type { PageServerLoad } from './$types';

export const load = (async (event) => {
  const { db, session, unprotectedOnly } = requireDemoView(event);
  const [{ links }, timezone] = await Promise.all([
    listLinks(db, { limit: 5, unprotectedOnly }),
    effectiveTimeZone(db, session?.user.timezone ?? null),
  ]);
  event.setHeaders({ 'cache-control': 'private, no-store' });
  let report: AnalyticsReport | null = null;
  let popularLinks: Array<{
    key: string;
    clicks: number;
    title: string | null;
    url: string | null;
    id: string | null;
    destinationOrigin: string;
  }> = [];
  let previous: {
    total: number;
    from: string;
    to: string;
    estimated: boolean;
  } | null = null;
  let breakdowns: Array<{
    dimension: AnalyticsDimension;
    result: BreakdownResult | null;
  }> = [];
  try {
    const env = event.locals.env;
    const { ANALYTICS_SQL: binding, LINKROVIA_CLICKS_DATASET: dataset } = env;
    const sample = dev ? null : await demoAnalyticsRepository(env);
    const repository = dev
      ? new MockAnalyticsRepository()
      : (sample?.repository ??
        (binding ? new CloudflareAnalyticsRepository(binding, dataset) : null));
    if (!repository) throw new Error('Analytics SQL binding is unavailable');
    const parsed = parseAnalyticsQuery(
      new URLSearchParams({ dimension: 'link' }),
      timezone,
    );
    report = await loadAnalyticsReport(event.locals.env, parsed, {
      development: dev,
    });
    const priorEnd = Temporal.PlainDate.from(parsed.from).subtract({ days: 1 });
    const priorStart = priorEnd.subtract({ days: 13 });
    const prior = parseAnalyticsQuery(
      new URLSearchParams({
        from: priorStart.toString(),
        to: priorEnd.toString(),
      }),
      timezone,
    );
    const dimensions = ['country', 'referrer', 'os', 'rule'] as const;
    const [priorResult, ...dimensionResults] = await Promise.allSettled([
      repository.getClickTrend({ ...prior.query, granularity: 'day' }),
      ...dimensions.map((dimension) =>
        repository.getBreakdown(parsed.query, dimension),
      ),
    ]);
    if (priorResult.status === 'fulfilled' && 'series' in priorResult.value) {
      previous = {
        total: priorResult.value.series.reduce(
          (sum, row) => sum + row.clicks,
          0,
        ),
        from: prior.from,
        to: prior.to,
        estimated: priorResult.value.meta.estimated,
      };
    }
    breakdowns = dimensions.map((dimension, index) => {
      const result = dimensionResults[index];
      return {
        dimension,
        result:
          result.status === 'fulfilled' && 'breakdown' in result.value
            ? result.value
            : null,
      };
    });
    popularLinks = await Promise.all(
      report.breakdown.slice(0, 5).map(async (row) => {
        const link =
          report?.meta.source === 'analytics-engine' || sample
            ? await getLink(db, row.key, { unprotectedOnly })
            : null;
        return {
          ...row,
          id: link?.id ?? null,
          title: link?.title ?? null,
          url: link ? shortUrl(link, event.url) : null,
          destinationOrigin:
            parseDestinationUrl(link?.destinationUrl)?.origin ?? '',
        };
      }),
    );
  } catch {
    report = null;
    popularLinks = [];
  }
  return {
    report,
    popularLinks,
    previous,
    breakdowns,
    recentLinks: links.map((link) => ({
      id: link.id,
      title: link.title,
      shortUrl: shortUrl(link, event.url),
      destinationOrigin: parseDestinationUrl(link.destinationUrl)?.origin ?? '',
      isActive: link.isActive,
    })),
  };
}) satisfies PageServerLoad;
