<script lang="ts">
  import { onMount } from 'svelte';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import ChartNoAxesCombined from '@lucide/svelte/icons/chart-no-axes-combined';
  import Check from '@lucide/svelte/icons/check';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Copy from '@lucide/svelte/icons/copy';
  import Link2 from '@lucide/svelte/icons/link-2';
  import PenLine from '@lucide/svelte/icons/pen-line';
  import X from '@lucide/svelte/icons/x';
  import Search from '@lucide/svelte/icons/search';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import { brand } from '$lib/brand';
  import { analyticsMessages } from '$lib/components/analytics/messages';
  import DestinationFavicon from '$lib/components/links/DestinationFavicon.svelte';
  import { screenshotMessages } from '$lib/i18n/screenshots';
  import { backupMessages } from '../backup/messages';
  import { linkExtra, linkMessages } from '$lib/i18n/links';
  import { detailNavigation, listMessages } from './messages';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let m = $derived(linkMessages(data.locale));
  let x = $derived(linkExtra(data.locale));
  let copy = $derived(listMessages[data.locale]);
  let analytics = $derived(analyticsMessages(data.locale));
  let updated = $derived(backupMessages(data.locale).updated);
  let screenshotCopy = $derived(screenshotMessages(data.locale));
  let failedScreenshots = $state(new Set<string>());
  type Filter = keyof typeof data.filters | 'sort';
  let applied = $derived(
    (
      [
        ['q', m.searchLinks, data.filters.q],
        [
          'domain',
          m.domain,
          data.domains.find(({ id }) => id === data.filters.domain)?.hostname ??
            data.filters.domain,
        ],
        ['tag', m.tag, data.filters.tag],
        [
          'status',
          m.status,
          data.filters.status === 'active'
            ? m.active
            : data.filters.status === 'inactive'
              ? m.inactive
              : data.filters.status,
        ],
        [
          'sort',
          copy.sort,
          data.sort === 'created_asc'
            ? copy.oldest
            : data.sort === 'updated_desc'
              ? copy.recentlyUpdated
              : '',
        ],
      ] satisfies [Filter, string, string][]
    ).filter(([, , value]) => value),
  );
  let hasFilters = $derived(applied.length > 0);
  let hasAdvancedFilters = $derived(
    Boolean(data.filters.domain || data.filters.status || data.filters.tag) ||
      data.sort !== 'created_desc',
  );
  let canCopy = $state(false);
  let copyResult = $state<{ id: string; url: string; success: boolean } | null>(
    null,
  );
  let dateTime = $derived(
    new Intl.DateTimeFormat(data.locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: data.timeZone,
    }),
  );

  let updatedDate = $derived(
    new Intl.DateTimeFormat(data.locale, {
      month: 'short',
      day: 'numeric',
      timeZone: data.timeZone,
    }),
  );

  onMount(() => {
    canCopy = typeof navigator.clipboard?.writeText === 'function';
  });

  function filterHref(options: {
    tag?: string;
    page?: number;
    clear?: Filter;
  }) {
    const { tag, page = 1, clear } = options;
    const params = new URLSearchParams();
    const filters = { ...data.filters, tag: tag ?? data.filters.tag };
    for (const [key, value] of Object.entries(filters)) {
      if (value && key !== clear) params.set(key, value);
    }
    if (clear !== 'sort' && data.sort !== 'created_desc') {
      params.set('sort', data.sort);
    }
    if (page > 1) params.set('page', String(page));
    if (data.screenshotsAvailable)
      params.set('screenshots', data.screenshotsShown ? '1' : '0');
    return `?${params}`;
  }

  function screenshotsHref() {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(data.filters)) {
      if (value) params.set(key, value);
    }
    if (data.sort !== 'created_desc') params.set('sort', data.sort);
    if (data.pagination.page > 1)
      params.set('page', String(data.pagination.page));
    params.set('screenshots', data.screenshotsShown ? '0' : '1');
    return `/admin/links?${params}`;
  }

  let pageNumbers = $derived.by(() => {
    const { page, totalPages } = data.pagination;
    const numbers = new Set([1, totalPages, page - 1, page, page + 1]);
    return [...numbers]
      .filter((number) => number >= 1 && number <= totalPages)
      .sort((a, b) => a - b);
  });

  async function copyUrl(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      copyResult = { id, url, success: true };
    } catch {
      copyResult = { id, url, success: false };
    }
  }
</script>

<svelte:head><title>{m.links} · {brand.name}</title></svelte:head>

<section class="link-library" aria-label={m.links}>
  <form method="GET" role="search" class="toolbar" aria-label={m.searchLinks}>
    <label for="link-search" class="sr-only">{m.searchLinks}</label>
    <div class="search-box">
      <Search size={18} aria-hidden="true" />
      <input
        id="link-search"
        class="admin-control"
        name="q"
        type="search"
        value={data.filters.q}
        placeholder={m.searchLinks}
      />
    </div>
    <button type="submit" class="admin-button apply">
      {m.search}
    </button>
    <input
      class="filter-control"
      id="list-filters-toggle"
      type="checkbox"
      aria-controls="list-filters"
      checked={hasAdvancedFilters}
    />
    <label for="list-filters-toggle" class="admin-button filter-toggle">
      <SlidersHorizontal size={16} aria-hidden="true" />
      <span>{m.filter}</span>
    </label>
    <div id="list-filters" class="filters">
      <label>
        <span class="sr-only">{m.domain}</span>
        <select class="admin-control" name="domain">
          <option value="">{m.allDomains}</option>
          {#each data.domains as domain (domain.id)}
            <option
              value={domain.id}
              selected={data.filters.domain === domain.id}
            >
              {domain.hostname}
            </option>
          {/each}
        </select>
      </label>
      <label>
        <span class="sr-only">{m.status}</span>
        <select class="admin-control" name="status">
          <option value="">{m.allStatuses}</option>
          <option value="active" selected={data.filters.status === 'active'}>
            {m.active}
          </option>
          <option
            value="inactive"
            selected={data.filters.status === 'inactive'}
          >
            {m.inactive}
          </option>
        </select>
      </label>
      <label>
        <span class="sr-only">{m.tag}</span>
        <input
          class="admin-control"
          name="tag"
          value={data.filters.tag}
          placeholder={m.tag}
        />
      </label>
      <label>
        <span class="sr-only">{copy.sort}</span>
        <select class="admin-control" name="sort" aria-label={copy.sort}>
          <option value="created_desc" selected={data.sort === 'created_desc'}>
            {copy.newest}
          </option>
          <option value="created_asc" selected={data.sort === 'created_asc'}>
            {copy.oldest}
          </option>
          <option value="updated_desc" selected={data.sort === 'updated_desc'}>
            {copy.recentlyUpdated}
          </option>
        </select>
      </label>
      <button class="admin-button apply-compact" type="submit">
        {m.filter}
      </button>
    </div>
    {#if hasFilters}
      <ul class="applied-filters" aria-label={m.filter}>
        {#each applied as [key, label, value] (key)}
          <li>
            <a
              class="filter-chip"
              href={filterHref({ clear: key })}
              aria-label={`${copy.clear} · ${label} · ${value}`}
            >
              <span>{label} · {value}</span>
              <X size={13} aria-hidden="true" />
            </a>
          </li>
        {/each}
        {#if applied.length > 1 && data.links.length}
          <li><a class="clear-filters" href="/admin/links">{copy.clear}</a></li>
        {/if}
      </ul>
    {/if}
  </form>

  {#if data.screenshotsAvailable}
    <a class="screenshot-toggle admin-button" href={screenshotsHref()}>
      {data.screenshotsShown
        ? screenshotCopy.hideThumbnails
        : screenshotCopy.showThumbnails}
    </a>
  {/if}

  <p class="copy-feedback" class:has-feedback={copyResult} role="status">
    {#if copyResult}
      {copyResult.success ? copy.copied : copy.copyError}
      {#if !copyResult.success}<code>{copyResult.url}</code>{/if}
    {/if}
  </p>

  {#if data.links.length === 0}
    <div class="context-panel empty">
      <Link2 size={24} aria-hidden="true" />
      <p>{hasFilters ? detailNavigation[data.locale].noMatches : m.empty}</p>
      {#if hasFilters}
        <a class="workspace-link" href="/admin/links">{copy.clear}</a>
      {:else}
        <a class="workspace-link" href="/admin/links/new">
          {m.create}
          <ArrowRight size={16} aria-hidden="true" />
        </a>
      {/if}
    </div>
  {:else}
    <table class="link-results" aria-label={m.links}>
      <thead>
        <tr>
          <th scope="col">{m.shortUrl}</th>
          <th scope="col">{m.slug}</th>
          <th scope="col">{m.destination}</th>
          <th scope="col">{m.tag}</th>
          <th scope="col">{m.status}</th>
          <th scope="col">{updated}</th>
          <th scope="col"><span class="sr-only">{copy.actions}</span></th>
        </tr>
      </thead>
      <tbody>
        {#each data.links as link (link.id)}
          {@const linkPage = `/admin/links/${encodeURIComponent(link.id)}`}
          {@const linkLabel = link.title || link.slug}
          <tr class="link-row">
            <th scope="row" class="identity">
              <div class="record">
                {#if data.screenshotsShown && link.screenshot?.version && !failedScreenshots.has(link.id)}
                  <a
                    class="screenshot-thumb"
                    href={linkPage}
                    aria-label={`${screenshotCopy.title} · ${link.title || link.slug}`}
                  >
                    <img
                      src={`/admin/links/${encodeURIComponent(link.id)}/screenshot/image?v=${encodeURIComponent(link.screenshot.version)}`}
                      alt=""
                      loading="lazy"
                      width="80"
                      height="45"
                      onerror={() =>
                        (failedScreenshots = new Set([
                          ...failedScreenshots,
                          link.id,
                        ]))}
                    />
                  </a>
                {:else}
                  <DestinationFavicon
                    destinationUrl={link.destinationHref ?? ''}
                    enabled={data.destinationIconsEnabled}
                  />
                {/if}
                <div class="link-addresses">
                  <a
                    class="short-url"
                    href={link.shortUrl}
                    title={link.shortUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span class="address-text">
                      {link.shortUrl.replace(/^https?:\/\//, '')}
                    </span>
                    <ArrowUpRight size={12} aria-hidden="true" />
                    <span class="sr-only"> · {x.opensInNewTab}</span>
                  </a>
                  {#if data.screenshotsShown && link.screenshot?.busy}
                    <span class="screenshot-busy">{screenshotCopy.queued}</span>
                  {/if}
                  {#if link.title}
                    <a class="record-title" href={linkPage} title={link.title}>
                      {link.title}
                    </a>
                  {/if}
                </div>
              </div>
            </th>
            <td class="slug-cell">
              <span class="mobile-field" aria-hidden="true">{m.slug}</span>
              <code>{link.slug}</code>
            </td>
            <td class="destination-cell">
              {#if link.destinationHref}
                <a
                  class="destination"
                  href={link.destinationHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={link.destinationUrl}
                >
                  <span class="address-text">{link.destinationUrl}</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                  <span class="sr-only"> · {x.opensInNewTab}</span>
                </a>
              {:else}
                <span class="destination unsafe-destination">
                  {link.destinationUrl}
                </span>
              {/if}
            </td>
            <td class="tags-cell" class:no-tags={link.tags.length === 0}>
              <div class="tags">
                {#each link.tags as tag (tag)}
                  <a
                    class="tag"
                    href={filterHref({ tag })}
                    aria-label={`${m.tag} · ${tag}`}
                  >
                    {tag}
                  </a>
                {:else}
                  <span aria-hidden="true">—</span>
                {/each}
              </div>
            </td>
            <td class="status-cell">
              <span class={['status', { enabled: link.isActive }]}>
                {link.isActive ? m.active : m.inactive}
              </span>
              {#if link.startsAt !== null || link.expiresAt !== null}
                <div class="schedule">
                  {#if link.startsAt !== null}
                    <span>
                      {m.startsAt}
                      <time
                        datetime={new Date(link.startsAt * 1000).toISOString()}
                      >
                        {dateTime.format(link.startsAt * 1000)}
                      </time>
                      ({data.timeZone})
                    </span>
                  {/if}
                  {#if link.expiresAt !== null}
                    <span>
                      {m.expiresAt}
                      <time
                        datetime={new Date(link.expiresAt * 1000).toISOString()}
                      >
                        {dateTime.format(link.expiresAt * 1000)}
                      </time>
                      ({data.timeZone})
                    </span>
                  {/if}
                </div>
              {/if}
            </td>
            <td class="updated-cell">
              <time
                class="updated"
                datetime={new Date(link.updatedAt * 1000).toISOString()}
                title={`${dateTime.format(link.updatedAt * 1000)} (${data.timeZone})`}
              >
                <span class="sr-only">
                  {updated} · {dateTime.format(link.updatedAt * 1000)} ({data.timeZone})
                </span>
                <span aria-hidden="true">
                  {updatedDate.format(link.updatedAt * 1000)}
                </span>
              </time>
            </td>
            <td class="actions-cell">
              <div class="row-actions">
                {#if canCopy}
                  <button
                    type="button"
                    title={copy.copy}
                    aria-label={`${copy.copy} · ${linkLabel}`}
                    onclick={() => copyUrl(link.id, link.shortUrl)}
                  >
                    {#if copyResult?.id === link.id && copyResult.url === link.shortUrl && copyResult.success}
                      <Check size={16} aria-hidden="true" />
                    {:else}
                      <Copy size={16} aria-hidden="true" />
                    {/if}
                  </button>
                {/if}
                <a
                  href={linkPage}
                  title={m.edit}
                  aria-label={`${m.edit} · ${linkLabel}`}
                >
                  <PenLine size={16} aria-hidden="true" />
                </a>
                <a
                  href={`${linkPage}/analytics`}
                  title={analytics.linkTitle}
                  aria-label={`${analytics.linkTitle} · ${linkLabel}`}
                >
                  <ChartNoAxesCombined size={16} aria-hidden="true" />
                </a>
              </div>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  {#if data.pagination.totalPages > 1}
    <nav class="results-footer" aria-label={m.pagination}>
      {#if data.pagination.page > 1}
        <a
          class="pagination-direction previous-page"
          href={filterHref({ page: data.pagination.page - 1 })}
          aria-label={m.previous}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          <span>{m.previous}</span>
        </a>
      {/if}
      <div class="page-numbers">
        {#each pageNumbers as number, index (number)}
          {#if index > 0 && number - pageNumbers[index - 1] > 1}
            <span class="page-ellipsis" aria-hidden="true">…</span>
          {/if}
          <a
            class="page-number"
            href={filterHref({ page: number })}
            aria-label={`${m.page} ${number}`}
            aria-current={number === data.pagination.page ? 'page' : undefined}
          >
            {number}
          </a>
        {/each}
      </div>
      {#if data.pagination.page < data.pagination.totalPages}
        <a
          class="pagination-direction next-page"
          href={filterHref({ page: data.pagination.page + 1 })}
          aria-label={m.next}
        >
          <span>{m.next}</span>
          <ChevronRight size={16} aria-hidden="true" />
        </a>
      {/if}
    </nav>
  {/if}
</section>

<style>
  .link-library {
    container: link-library / inline-size;
    min-width: 0;
  }
  .toolbar {
    display: grid;
    grid-template-columns: minmax(0, 22rem) auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .toolbar :is(input:not([type='checkbox']), select) {
    width: 100%;
    min-height: 2.25rem;
    font-size: 0.8125rem;
  }
  .search-box {
    display: flex;
    align-items: center;
    position: relative;
    color: var(--ui-text-muted);
  }
  .search-box :global(svg) {
    position: absolute;
    inset-inline-start: 0.75rem;
    pointer-events: none;
  }
  .toolbar input[type='search'] {
    padding-inline-start: 2.4rem;
  }
  .apply,
  .filter-toggle {
    min-height: 2.25rem;
    grid-row: 1;
  }
  .apply {
    grid-column: 2;
  }
  .filter-toggle {
    grid-column: 4;
    cursor: pointer;
  }
  .filter-control {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }
  .filter-control:focus-visible + .filter-toggle {
    outline: 2px solid var(--ui-focus);
    outline-offset: 3px;
  }
  .filter-control:checked + .filter-toggle {
    background: var(--ui-accent-surface);
    color: var(--ui-link);
  }
  .filters {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.5rem;
    grid-column: 1 / -1;
    padding: 0.625rem;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface);
  }
  .filters label {
    min-width: 0;
  }
  .filter-control:not(:checked) ~ .filters,
  .apply-compact {
    display: none;
  }
  .applied-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    grid-column: 1 / -1;
    gap: 0.375rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .applied-filters li {
    min-width: 0;
    max-width: 100%;
  }
  .filter-chip,
  .clear-filters {
    display: inline-flex;
    min-height: 2rem;
    max-width: 100%;
    align-items: center;
    gap: 0.375rem;
    padding-inline: 0.5rem;
    color: var(--ui-link);
    font-size: 0.8125rem;
  }
  .filter-chip {
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface);
  }
  .filter-chip span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .filter-chip :global(svg) {
    flex: none;
  }
  .filter-chip:hover,
  .row-actions a:hover,
  .row-actions button:hover {
    background: var(--ui-accent-surface);
    color: var(--ui-link);
  }
  .clear-filters {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .link-results {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    text-align: start;
  }
  .link-results thead {
    border-block: 1px solid var(--ui-border);
    color: var(--ui-text-muted);
    font-size: 0.75rem;
  }
  .link-results thead th {
    padding: 0.6rem 0.6rem;
    text-align: start;
    font-weight: 620;
  }
  .link-results thead th:nth-child(1) {
    width: 23%;
  }
  .link-results thead th:nth-child(2) {
    width: 13%;
  }
  .link-results thead th:nth-child(3) {
    width: 23%;
  }
  .link-results thead th:nth-child(4) {
    width: 11%;
  }
  .link-results thead th:nth-child(5) {
    width: 13%;
  }
  .link-results thead th:last-child {
    width: 7rem;
  }
  .link-row > :is(th, td) {
    padding: 0.25rem 0.6rem;
    border-block-end: 1px solid var(--ui-border);
    text-align: start;
    overflow-wrap: anywhere;
  }
  .link-row:hover,
  .link-row:focus-within {
    background: var(--ui-surface-raised);
  }
  .identity {
    font-weight: 400;
  }
  .record {
    display: flex;
    min-height: 2.65rem;
    align-items: center;
    gap: 0.55rem;
  }
  .link-addresses {
    display: grid;
    min-width: 0;
  }
  .short-url,
  .destination,
  .record-title {
    display: flex;
    width: fit-content;
    min-width: 0;
    max-width: 100%;
    align-items: center;
    gap: 0.25rem;
    text-underline-offset: 0.2em;
  }
  .short-url,
  a.destination,
  .record-title,
  .tag {
    min-inline-size: 1.5rem;
    min-block-size: 1.5rem;
  }
  .short-url {
    color: var(--ui-text);
    font-size: 0.85rem;
    font-weight: 650;
  }
  .destination,
  .record-title {
    color: var(--ui-text-muted);
    font-size: 0.79rem;
  }
  .record-title {
    min-width: 0;
    line-height: 1.3;
  }
  .record-title:hover,
  .short-url:hover,
  a.destination:hover,
  .tag:hover {
    color: var(--ui-link);
    text-decoration: underline;
  }
  .short-url :global(svg),
  .destination :global(svg) {
    flex: none;
  }
  .address-text {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  a:focus-visible .address-text,
  .unsafe-destination {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .slug-cell code {
    color: var(--ui-text);
    font-family: var(--ui-mono);
    font-size: 0.76rem;
    overflow-wrap: anywhere;
  }
  .mobile-field {
    display: none;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 0.45rem;
    color: var(--ui-text-muted);
    font-size: 0.76rem;
  }
  .tag {
    display: inline-flex;
    align-items: center;
  }
  .status,
  .updated {
    color: var(--ui-text-muted);
    font-size: 0.76rem;
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }
  .status::before {
    content: '';
    flex: none;
    width: 0.375rem;
    height: 0.375rem;
    border-radius: 50%;
    background: currentColor;
  }
  .status.enabled::before {
    background: var(--ui-positive);
  }
  .schedule {
    display: grid;
    gap: 0.1rem;
    color: var(--ui-text-muted);
    font-size: 0.72rem;
  }
  .updated {
    font-variant-numeric: tabular-nums;
  }
  .row-actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
  }
  .row-actions a,
  .row-actions button {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--ui-radius-sm);
    color: var(--ui-text-muted);
  }
  .copy-feedback.has-feedback {
    padding: 0.45rem 0.65rem;
    margin-bottom: 0.5rem;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface);
    color: var(--ui-link);
    font-size: 0.875rem;
  }
  .copy-feedback code {
    overflow-wrap: anywhere;
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    padding: 2.25rem 1rem;
    color: var(--ui-text-muted);
    text-align: center;
  }
  .empty :global(svg) {
    color: var(--ui-link);
  }

  .results-footer {
    display: flex;
    justify-content: center;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0.9rem 0;
  }
  .page-numbers {
    display: flex;
    align-items: center;
    gap: 0.2rem;
  }
  .page-number,
  .screenshot-toggle {
    width: fit-content;
    margin-block: 0.75rem;
  }
  .screenshot-thumb {
    display: block;
    width: 5rem;
    height: 2.8125rem;
    flex: 0 0 5rem;
    overflow: hidden;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface-muted);
  }
  .screenshot-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .screenshot-busy {
    color: var(--ui-text-muted);
    font-size: 0.75rem;
  }

  .pagination-direction,
  .page-ellipsis {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 2.5rem;
    min-height: 2.5rem;
    padding: 0.35rem 0.55rem;
    border-radius: var(--ui-radius-sm);
    font-size: 0.85rem;
  }
  .page-number,
  .pagination-direction {
    color: var(--ui-link);
    text-decoration: none;
  }
  .pagination-direction {
    gap: 0.25rem;
  }
  .page-number:hover,
  .pagination-direction:hover,
  .page-number[aria-current='page'] {
    background: var(--ui-accent-surface);
  }
  .page-number[aria-current='page'] {
    font-weight: 700;
  }
  .page-ellipsis {
    min-width: 1rem;
    color: var(--ui-text-muted);
  }

  @container link-library (max-width: 36rem) {
    .results-footer {
      display: grid;
      grid-template-columns: 2.5rem minmax(0, max-content) 2.5rem;
      gap: 0.2rem;
    }
    .results-footer > * {
      grid-row: 1;
    }
    .previous-page {
      grid-column: 1;
    }
    .page-numbers {
      grid-column: 2;
      flex-wrap: wrap;
      justify-content: center;
      gap: 0.1rem;
    }
    .page-number {
      min-width: 2rem;
      padding-inline: 0.3rem;
    }
    .page-ellipsis {
      padding-inline: 0.1rem;
    }
    .next-page {
      grid-column: 3;
    }
    .pagination-direction span {
      display: none;
    }
  }

  @container link-library (max-width: 57rem) {
    .link-results,
    .link-results tbody {
      display: block;
    }
    .link-results thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .link-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: 0.65rem;
      padding-block: 0.45rem;
      border-block-start: 1px solid var(--ui-border);
    }
    .link-row:last-child {
      border-block-end: 1px solid var(--ui-border);
    }
    .link-row > :is(th, td) {
      min-width: 0;
      padding: 0;
      border: 0;
    }
    .identity,
    .destination-cell {
      grid-column: 1 / -1;
    }
    .slug-cell,
    .tags-cell {
      grid-column: 1;
    }
    .updated-cell {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .slug-cell {
      margin-block-start: 0.15rem;
    }
    .mobile-field {
      display: inline;
      margin-inline-end: 0.3rem;
      color: var(--ui-text-muted);
      font-size: 0.74rem;
    }
    .status-cell {
      grid-column: 2;
      grid-row: 2;
      max-width: 10rem;
      text-align: end;
    }
    .tags-cell.no-tags {
      display: none;
    }
    .actions-cell {
      grid-column: 2;
      grid-row: 4;
      align-self: center;
    }
    .row-actions a,
    .row-actions button {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
    .toolbar {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }
    .filter-toggle {
      grid-column: 3;
    }
    .apply,
    .filter-toggle,
    .toolbar :is(input:not([type='checkbox']), select),
    .filter-chip,
    .clear-filters {
      min-height: 2.75rem;
    }
    .filters {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .apply-compact {
      display: block;
    }
  }
  @container link-library (max-width: 27rem) {
    .filter-toggle span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .filter-toggle {
      min-width: 2.75rem;
      padding-inline: 0.55rem;
    }
    .link-row .status-cell {
      max-width: 8rem;
    }
  }
</style>
