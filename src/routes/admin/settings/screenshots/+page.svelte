<script lang="ts">
  import { brand } from '$lib/brand';
  import { screenshotMessages } from '$lib/i18n/screenshots';
  import DemoSettingsNotice from '../DemoSettingsNotice.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let m = $derived(screenshotMessages(data.locale));
  let csrfToken = $derived(data.csrfToken ?? '');
  let readiness = $derived(data.overview.readiness);
  let statusLabel = $derived(
    readiness.state === 'ready'
      ? m.ready
      : readiness.state === 'not_configured'
        ? m.notConfigured
        : readiness.state === 'security_verification_required'
          ? m.securityRequired
          : m.disabled,
  );
  let format = $derived(
    new Intl.DateTimeFormat(data.locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }),
  );
  let number = $derived(new Intl.NumberFormat(data.locale));
  function date(value: number | null) {
    return value === null
      ? m.unknown
      : `${format.format(new Date(value * 1000))} UTC`;
  }
  function bytes(value: number) {
    return `${number.format(value)} ${m.bytesUnit}`;
  }
</script>

<svelte:head><title>{m.setupTitle} · {brand.name}</title></svelte:head>
<div class="workspace-page">
  <header class="context-header">
    <h1>{m.setupTitle}</h1>
    <p>{m.setupIntro}</p>
    {#if data.demoGuest}<DemoSettingsNotice locale={data.locale} />{/if}
  </header>
  <div class="workspace-columns">
    <div class="admin-section-stack">
      <section
        class="workspace-section space-y-4"
        aria-labelledby="screenshot-status-heading"
      >
        <div class="admin-section-header">
          <h2 id="screenshot-status-heading">{statusLabel}</h2>
        </div>
        <dl class="resource-state">
          <div>
            <dt>Browser Run</dt>
            <dd>{readiness.browser ? m.ready : m.notConfigured}</dd>
          </div>
          <div>
            <dt>R2</dt>
            <dd>{readiness.storage ? m.ready : m.notConfigured}</dd>
          </div>
          <div>
            <dt>{m.queueBinding}</dt>
            <dd>{readiness.queue ? m.ready : m.notConfigured}</dd>
          </div>
          <div>
            <dt>{m.consumerTest}</dt>
            <dd>
              {data.overview.consumerCheckedAt
                ? m.consumerConfirmed
                : data.overview.consumerTestAt
                  ? m.consumerPending
                  : m.consumerUnknown}
            </dd>
          </div>
        </dl>
        <p class="text-sm text-muted">{m.securityGate}</p>
        <p class="text-sm text-muted">{m.testSecurity}</p>
        {#if !readiness.storage || !readiness.queue}<p
            class="text-sm text-muted"
          >
            {m.testIncomplete}
          </p>{/if}
        <form method="POST" action="?/test">
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <button
            class="admin-button"
            type="submit"
            disabled={!readiness.storage ||
              !readiness.queue ||
              !!(
                data.overview.consumerTestAt &&
                Date.now() - data.overview.consumerTestAt * 1000 < 60_000
              )}
          >
            {m.test}
          </button>
          {#if data.overview.consumerTestAt && Date.now() - data.overview.consumerTestAt * 1000 < 60_000}
            <p class="mt-2 text-sm text-muted">
              {m.consumerConfirmed} · {date(data.overview.consumerCheckedAt)}
            </p>
          {/if}
        </form>
        {#if form?.screenshotError}
          <p class="text-sm text-negative" role="alert">
            {form.screenshotError === 'cooldown'
              ? m.cooldown
              : form.screenshotError === 'security_verification_required'
                ? m.securityRequired
                : m.testUnavailable}
          </p>
        {:else if data.result === 'test_sent'}
          <p class="text-sm" role="status">{m.testSentResult}</p>
        {/if}
        <div class="dashboard-links">
          <a
            href="https://dash.cloudflare.com/?to=/:account/workers-and-pages"
            target="_blank"
            rel="noopener noreferrer"
          >
            {m.dashboard} ↗
          </a>
          <a
            href="https://github.com/enjoydarts/linkrovia/blob/main/docs/deployment.md#destination-screenshots-optional-profile"
          >
            {m.cloudflareGuide}
          </a>
        </div>
      </section>

      <form method="POST" action="?/save" class="workspace-section space-y-4">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <div class="admin-section-header"><h2>{m.preferences}</h2></div>
        <p class="text-sm text-muted">{m.privacy}</p>
        <p class="text-sm text-muted">{m.privacyCosts}</p>
        <p class="text-sm text-muted">{m.estimates}</p>
        <fieldset class="space-y-3" disabled={data.overview.purgePending}>
          <label class="flex items-center gap-2">
            <input
              type="checkbox"
              name="enabled"
              value="on"
              checked={data.overview.preferences.enabled}
              aria-describedby="screenshot-paid-notice"
              disabled={!data.overview.preferences.enabled &&
                readiness.state !== 'ready'}
            />
            <span>{m.enabled}</span>
          </label>
          <p id="screenshot-paid-notice" class="text-sm text-muted pl-6">
            {m.paidNotice}
            <a
              class="underline"
              href="https://developers.cloudflare.com/workers/platform/pricing/"
              target="_blank"
              rel="noreferrer"
            >
              {m.planPricing}
            </a>
          </p>
          <label class="flex items-center gap-2">
            <input
              type="checkbox"
              name="autoCapture"
              value="on"
              checked={data.overview.preferences.autoCapture}
            />
            <span>{m.auto}</span>
          </label>
          <label class="flex items-center gap-2">
            <input
              type="checkbox"
              name="listThumbnails"
              value="on"
              checked={data.overview.preferences.listThumbnails}
            />
            <span>{m.thumbnails}</span>
          </label>
          <label class="limit-label">
            <span>{m.daily}</span><input
              class="admin-control"
              type="number"
              name="dailyLimit"
              min="0"
              max={data.limits.daily}
              value={data.overview.preferences.dailyLimit}
            />
          </label>
          <label class="limit-label">
            <span>{m.monthly}</span><input
              class="admin-control"
              type="number"
              name="monthlyLimit"
              min="0"
              max={data.limits.monthly}
              value={data.overview.preferences.monthlyLimit}
            />
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" name="confirmIncrease" value="on" />
            <span>{m.increase}</span>
          </label>
        </fieldset>
        <div class="admin-form-footer">
          {#if data.result === 'saved'}<p role="status">{m.save} ✓</p>{/if}
          {#if form?.screenshotError}<p role="alert" class="text-negative">
              {form.screenshotError === 'confirm_increase'
                ? m.increase
                : m.testUnavailable}
            </p>{/if}
          <button
            type="submit"
            class="admin-button admin-button-primary"
            disabled={data.overview.purgePending}
          >
            {m.save}
          </button>
        </div>
      </form>

      <section
        class="workspace-section space-y-4"
        aria-labelledby="screenshot-usage-heading"
      >
        <div class="admin-section-header">
          <h2 id="screenshot-usage-heading">{m.attempts}</h2>
        </div>
        <div class="usage-columns">
          <div>
            <h3>{m.today}</h3>
            <dl class="usage-list">
              <div>
                <dt>{m.attempts}</dt>
                <dd>
                  {number.format(data.overview.day.attempts)} / {number.format(
                    data.overview.preferences.dailyLimit,
                  )}
                </dd>
              </div>
              <div>
                <dt>{m.remainingAttempts}</dt>
                <dd>
                  {number.format(
                    Math.max(
                      0,
                      data.overview.preferences.dailyLimit -
                        data.overview.day.attempts,
                    ),
                  )}
                </dd>
              </div>
              <div>
                <dt>{m.succeeded}</dt>
                <dd>{number.format(data.overview.day.successes)}</dd>
              </div>
              <div>
                <dt>{m.failedCount}</dt>
                <dd>{number.format(data.overview.day.failures)}</dd>
              </div>
              <div>
                <dt>{m.reserved}</dt>
                <dd>{number.format(data.overview.day.reserved_seconds)} s</dd>
              </div>
            </dl>
          </div>
          <div>
            <h3>{m.thisMonth}</h3>
            <dl class="usage-list">
              <div>
                <dt>{m.attempts}</dt>
                <dd>
                  {number.format(data.overview.month.attempts)} / {number.format(
                    data.overview.preferences.monthlyLimit,
                  )}
                </dd>
              </div>
              <div>
                <dt>{m.remainingAttempts}</dt>
                <dd>
                  {number.format(
                    Math.max(
                      0,
                      data.overview.preferences.monthlyLimit -
                        data.overview.month.attempts,
                    ),
                  )}
                </dd>
              </div>
              <div>
                <dt>{m.succeeded}</dt>
                <dd>{number.format(data.overview.month.successes)}</dd>
              </div>
              <div>
                <dt>{m.failedCount}</dt>
                <dd>{number.format(data.overview.month.failures)}</dd>
              </div>
              <div>
                <dt>{m.reserved}</dt>
                <dd>{number.format(data.overview.month.reserved_seconds)} s</dd>
              </div>
            </dl>
          </div>
        </div>
        <dl class="usage-list">
          <div>
            <dt>{m.stored}</dt>
            <dd>{number.format(data.overview.stored)}</dd>
          </div>
          <div>
            <dt>{m.storedBytes}</dt>
            <dd>{bytes(data.overview.storedBytes)}</dd>
          </div>
          <div>
            <dt>{m.pending}</dt>
            <dd>
              {number.format(data.overview.pending)}{data.overview.purgePending
                ? ` · ${m.purgeProgress}`
                : ''}
            </dd>
          </div>
          <div>
            <dt>{m.cleanupPending}</dt>
            <dd>{number.format(data.overview.cleanupPending)}</dd>
          </div>
          <div>
            <dt>{m.oldest}</dt>
            <dd>{date(data.overview.oldestPendingAt)}</dd>
          </div>
          <div>
            <dt>{m.failedJobs}</dt>
            <dd>{number.format(data.overview.failedJobs)}</dd>
          </div>
          <div>
            <dt>{m.lastCapture}</dt>
            <dd>{date(data.overview.lastSucceededAt)}</dd>
          </div>
          <div>
            <dt>{m.lastCleanup}</dt>
            <dd>{date(data.overview.lastCleanupAt)}</dd>
          </div>
        </dl>
      </section>

      <section
        class="workspace-section space-y-4"
        aria-labelledby="screenshot-purge-heading"
      >
        <div class="admin-section-header">
          <h2 id="screenshot-purge-heading">{m.deleteAll}</h2>
        </div>
        <p class="text-sm text-muted">
          {data.overview.purgePending
            ? m.purgeProgress
            : `${m.purgeConfirm} ${m.quotaRetained}`}
        </p>
        <form
          method="POST"
          action="?/purge"
          onsubmit={(event) => {
            if (!confirm(m.purgeConfirm)) event.preventDefault();
          }}
        >
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <label class="flex items-center gap-2">
            <input
              type="checkbox"
              name="confirm"
              value="on"
              required
              disabled={data.overview.purgePending}
            /><span>{m.purgeConfirm}</span>
          </label>
          <button
            class="admin-button admin-button-danger mt-3"
            type="submit"
            disabled={data.overview.purgePending}
          >
            {m.deleteAll}
          </button>
        </form>
        {#if data.overview.purgePending || data.result === 'purge_requested'}<p
            role="status"
          >
            {m.purgeProgress}
          </p>{/if}
      </section>
    </div>
  </div>
</div>

<style>
  .resource-state,
  .usage-list {
    display: grid;
    gap: 0.55rem;
    font-size: 0.875rem;
  }
  .resource-state div,
  .usage-list div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
  }
  .resource-state dd,
  .usage-list dd {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .limit-label {
    display: grid;
    max-width: 24rem;
    gap: 0.35rem;
    font-size: 0.875rem;
  }
  .limit-label input {
    max-width: 12rem;
  }
  .usage-columns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }
  .usage-columns h3 {
    margin-bottom: 0.6rem;
    font-weight: 600;
  }
  .dashboard-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.25rem;
    color: var(--ui-link);
    font-size: 0.875rem;
  }
  .dashboard-links a:hover {
    text-decoration: underline;
  }
  @media (max-width: 520px) {
    .usage-columns {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
