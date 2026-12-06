<script lang="ts">
  import { brand } from '$lib/brand';
  import AnalyticsActivationNotice from '$lib/components/analytics/AnalyticsActivationNotice.svelte';
  import ReportChart from '$lib/components/analytics/ReportChart.svelte';
  import { analyticsMessages } from '$lib/components/analytics/messages';
  import DestinationFavicon from '$lib/components/links/DestinationFavicon.svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import { messagesFor, uiMessages } from '$lib/i18n/locale';
  import { linkMessages } from '$lib/i18n/links';
  import type { PageProps } from './$types';
  let { data }: PageProps = $props();
  let messages = $derived(messagesFor(data.locale));
  let links = $derived(linkMessages(data.locale));
  let analytics = $derived(analyticsMessages(data.locale));
  let labels = $derived(uiMessages(data.locale).adminDashboard);
</script>

<svelte:head>
  <title>{messages['admin.overview']} · {brand.name}</title>
</svelte:head>
<div class="workspace-page">
  <header class="workspace-intro">
    <h1>{messages['admin.overview']}</h1>
    <a href="/admin/links/new" class="admin-button admin-button-primary">
      <Plus size={17} aria-hidden="true" />{links.create}
    </a>
  </header>
  {#if data.report}
    <section
      class="workspace-section overview-metric"
      aria-labelledby="overview-clicks"
    >
      <div class="metric-value">
        <div class="admin-section-header">
          <h2 id="overview-clicks">{analytics.clicks} · {labels.last14Days}</h2>
        </div>
        <strong>
          {data.report.totalClicks?.toLocaleString(data.locale) ?? '—'}
        </strong>
      </div>
      <div class="metric-period">
        <span>{data.report.meta.from} – {data.report.meta.to}</span>
        <span>
          {labels.previous14Days}: {#if data.previous}{data.previous.total.toLocaleString(
              data.locale,
            )}{#if data.previous.estimated}
              · {analytics.estimated}{/if}{:else}{labels.comparisonUnavailable}{/if}
        </span>
      </div>
    </section>
  {/if}
  <div class="dashboard-content">
    {#if data.analyticsDeferred}
      <AnalyticsActivationNotice
        locale={data.locale}
        canConfigure={data.user.role === 'owner'}
      />
    {:else}
      <section class="workspace-section" aria-labelledby="analytics-heading">
        <div class="admin-section-header section-heading">
          <h2 id="analytics-heading">{analytics.title}</h2>
          <a href="/admin/analytics">
            {labels.viewAnalytics} <span aria-hidden="true">→</span>
          </a>
        </div>
        {#if data.report}
          <div class="chart-heading">
            <h3>{analytics.daily}</h3>
            <span>
              {analytics.timezone}: {data.report.meta
                .timezone}{#if data.report.meta.dateBasis === 'UTC' && data.report.meta.timezone !== 'UTC'}
                · UTC{/if}
            </span>
          </div>
          <ReportChart
            kind="line"
            labels={data.report.series.map((row) => row.date)}
            values={data.report.series.map((row) => row.clicks)}
            label={analytics.clicks}
          />
          <div class="chart-footer">
            <p>
              {data.report.meta.source === 'analytics-engine'
                ? labels.delayed
                : analytics.sample}{#if data.report.meta.estimated}
                · {analytics.estimated}{/if}
            </p>
            <details>
              <summary>{analytics.daily}</summary>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{analytics.date}</th><th scope="col">
                      {analytics.clicks}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {#each data.report.series as row (row.date)}
                    <tr>
                      <th scope="row">{row.date}</th><td>
                        {row.clicks?.toLocaleString(data.locale) ?? '—'}
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </details>
          </div>
        {:else}
          <p class="empty" role="status">
            {labels.unavailable} ·
            <a href="/admin/analytics">{labels.viewAnalytics}</a>
          </p>
        {/if}
      </section>
    {/if}
    <div class="link-lists">
      <section
        class="workspace-section link-list"
        aria-labelledby="recent-links"
      >
        <div class="admin-section-header section-heading">
          <h2 id="recent-links">{messages['admin.recent']}</h2>
          <a href="/admin/links">
            {links.links} <span aria-hidden="true">→</span>
          </a>
        </div>
        {#if data.recentLinks.length}
          <ul>
            {#each data.recentLinks as link (link.id)}
              <li>
                <a class="recent-item" href={`/admin/links/${link.id}`}>
                  {#if data.destinationIconsEnabled && link.destinationOrigin}
                    <DestinationFavicon
                      destinationUrl={link.destinationOrigin}
                      enabled
                    />
                  {/if}
                  <span class="recent-label">
                    {#if link.title}<strong>{link.title}</strong>{/if}
                    <span class="recent-url">
                      {link.shortUrl.replace(/^https?:\/\//, '')}
                    </span>
                  </span>
                </a>
                <span class:enabled={link.isActive} class="state-indicator">
                  {link.isActive ? links.active : links.inactive}
                </span>
              </li>
            {/each}
          </ul>
        {:else}<p class="empty">{links.empty}</p>{/if}
      </section>
      {#if data.report}
        <section
          class="workspace-section link-list"
          aria-labelledby="popular-heading"
        >
          <div class="admin-section-header section-heading">
            <h2 id="popular-heading">{labels.popularLinks}</h2>
            <a href="/admin/analytics">
              {labels.viewAnalytics} <span aria-hidden="true">→</span>
            </a>
          </div>
          {#if data.popularLinks.length}
            <ul class="popular">
              {#each data.popularLinks as link (link.key)}
                <li>
                  <span class="popular-label">
                    {#if data.destinationIconsEnabled && link.destinationOrigin}
                      <DestinationFavicon
                        destinationUrl={link.destinationOrigin}
                        enabled
                      />
                    {/if}
                    {#if link.id}<a href={`/admin/links/${link.id}/analytics`}>
                        {link.title || link.url}
                      </a>{:else}{link.key || '—'}{/if}
                  </span><strong>
                    {link.clicks.toLocaleString(data.locale)}
                  </strong>
                </li>
              {/each}
            </ul>
          {:else}<p class="empty">{analytics.empty}</p>{/if}
        </section>
      {/if}
    </div>
  </div>
  {#if data.report}
    <section
      class="workspace-section link-list"
      aria-labelledby="breakdown-heading"
    >
      <div class="admin-section-header section-heading">
        <h2 id="breakdown-heading">{analytics.breakdown}</h2>
        <a href="/admin/analytics">
          {labels.viewAnalytics} <span aria-hidden="true">→</span>
        </a>
      </div>
      <div class="breakdowns">
        {#each data.breakdowns as item (item.dimension)}
          <section class="breakdown" aria-label={analytics[item.dimension]}>
            <h3>{analytics[item.dimension]}</h3>
            {#if item.result}
              {#if item.result.breakdown.length}
                <ul class="popular">
                  {#each item.result.breakdown.slice(0, 3) as row (row.key)}
                    <li>
                      <span>{row.key || '—'}</span><strong>
                        {row.clicks.toLocaleString(data.locale)}
                      </strong>
                    </li>
                  {/each}
                </ul>
                {#if item.result.estimated}<p class="breakdown-note">
                    {analytics.estimated}
                  </p>{/if}
              {:else}<p class="breakdown-note">{analytics.empty}</p>{/if}
            {:else}<p class="breakdown-note" role="status">
                {labels.unavailable}
              </p>{/if}
          </section>
        {/each}
      </div>
    </section>
  {/if}
</div>

<style>
  .overview-metric {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.85rem 2rem;
  }
  .metric-value,
  .metric-period {
    display: grid;
    gap: 0.35rem;
  }
  .metric-value strong {
    font-size: clamp(2rem, 4vw, 2.75rem);
    line-height: 1;
    letter-spacing: -0.05em;
    font-variant-numeric: tabular-nums;
  }
  .metric-period {
    color: var(--ui-text-muted);
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }
  .dashboard-content {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(300px, 1fr);
    align-items: start;
    gap: var(--admin-section-gap) 2rem;
  }
  .section-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    flex-wrap: wrap;
  }
  .section-heading > a {
    color: var(--ui-text-muted);
    font-size: 0.82rem;
    font-weight: 610;
    text-align: right;
  }
  .section-heading > a:hover {
    color: var(--ui-primary);
  }
  .chart-heading span,
  .chart-footer,
  .empty {
    color: var(--ui-text-muted);
    font-size: 0.83rem;
  }
  .breakdown-note {
    margin-top: 0.45rem;
    color: var(--ui-text-muted);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .breakdowns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
    gap: 1.25rem;
    margin-top: 1rem;
  }
  .breakdown h3 {
    font-size: 0.85rem;
    font-weight: 650;
  }
  .breakdown ul {
    margin-top: 0.4rem;
  }
  .breakdown li {
    min-height: 0;
    padding: 0.4rem 0;
    font-size: 0.83rem;
  }
  .chart-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }
  .chart-heading h3 {
    font-size: 0.9rem;
    font-weight: 650;
  }
  .chart-footer {
    border-top: 1px solid var(--ui-border);
    padding-top: 0.85rem;
    line-height: 1.5;
  }
  details {
    margin-top: 0.6rem;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  table {
    width: 100%;
    margin-top: 0.6rem;
    text-align: left;
    border-collapse: collapse;
  }
  th,
  td {
    padding: 0.4rem;
    border-bottom: 1px solid var(--ui-border);
  }
  .link-lists {
    display: grid;
    gap: var(--admin-section-gap);
  }
  .link-list ul {
    margin-top: 0.65rem;
  }
  .link-list li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-height: 2.75rem;
    padding-block: 0.55rem;
    border-top: 1px solid var(--ui-border);
  }
  .popular li span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .popular li a:hover,
  .recent-item:hover {
    text-decoration: underline;
  }
  .popular li strong {
    flex: none;
    font-size: 0.9rem;
    font-variant-numeric: tabular-nums;
  }
  .recent-item,
  .popular-label {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .recent-label {
    min-width: 0;
    display: grid;
    gap: 0.2rem;
  }
  .recent-url {
    overflow-wrap: anywhere;
    color: var(--ui-text-muted);
    font-size: 0.83rem;
  }
  .state-indicator {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.4rem;
    color: var(--ui-text-muted);
    font-size: 0.8125rem;
  }
  .state-indicator::before {
    inline-size: 0.375rem;
    block-size: 0.375rem;
    border-radius: 50%;
    background: var(--ui-text-muted);
    content: '';
  }
  .state-indicator.enabled::before {
    background: var(--ui-positive);
  }
  .empty {
    margin-top: 1rem;
  }
  @media (max-width: 1000px) {
    .dashboard-content {
      grid-template-columns: 1fr;
    }
    .link-lists {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 650px) {
    .link-lists {
      grid-template-columns: 1fr;
    }
  }
</style>
