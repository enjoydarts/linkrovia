<script lang="ts">
  import DemoSettingsNotice from '../DemoSettingsNotice.svelte';
  import { brand } from '$lib/brand';
  import '../../admin-context.css';
  import { resolve } from '$app/paths';
  import TurnstileWidget from '$lib/components/security/TurnstileWidget.svelte';
  import type { PageProps } from './$types';
  import { securityMessages } from './messages';

  let { data, form }: PageProps = $props();
  let messages = $derived(securityMessages(data.locale));
  let configurationIssue = $derived(
    data.status === 'ready' || data.status === 'test' ? undefined : data.status,
  );
</script>

<svelte:head>
  <title>{messages.title} · {brand.name}</title>
</svelte:head>

<div class="workspace-page">
  <header class="context-header">
    <h1>{messages.title}</h1>
    <p>{messages.intro}</p>
    {#if data.demoGuest}<DemoSettingsNotice locale={data.locale} />{/if}
  </header>

  <div class="admin-section-stack">
    <dl class="workspace-section space-y-4 text-sm">
      <div class="min-w-0 space-y-1">
        <dt class="font-medium">{messages.status}</dt>
        <dd>
          {data.enabled
            ? configurationIssue
              ? messages.incomplete
              : messages.enabled
            : messages.disabled}
        </dd>
      </div>
      <div class="min-w-0 space-y-1">
        <dt class="font-medium">{messages.hostname}</dt>
        <dd class="break-all"><code>{data.hostname}</code></dd>
      </div>
    </dl>

    {#if form?.error}
      <p role="alert" class="font-medium">{messages[form.error]}</p>
    {:else if data.enabled && configurationIssue}
      <p role="alert" class="font-medium">{messages[configurationIssue]}</p>
    {:else if form?.saved}
      <p role="status" class="font-medium">
        {form.saved === 'enabled' ? messages.saved : messages.turnedOff}
      </p>
    {/if}

    {#if !data.demoGuest && form?.reviewSiteKey}
      <form method="POST" action="?/enable" class="workspace-section space-y-3">
        <input type="hidden" name="csrfToken" value={data.csrfToken} />
        <input type="hidden" name="siteKey" value={form.reviewSiteKey} />
        <p>{messages.verify}</p>
        <TurnstileWidget
          siteKey={form.reviewSiteKey}
          action="security_settings"
          locale={data.locale}
        />
        <div class="admin-form-footer">
          <button
            disabled={data.demoGuest}
            type="submit"
            class="admin-button admin-button-primary"
          >
            {data.enabled ? messages.verifySave : messages.verifyEnable}
          </button>
          <a
            href={resolve('/admin/settings/security')}
            data-sveltekit-reload
            class="text-sm underline underline-offset-4"
          >
            {messages.edit}
          </a>
        </div>
      </form>
    {:else}
      <ol
        class="workspace-section list-decimal space-y-3 pl-5 marker:font-semibold"
      >
        <li class="space-y-1">
          <a
            class="font-medium underline underline-offset-4"
            href="https://dash.cloudflare.com/?to=/:account/turnstile"
          >
            {messages.manageWidget}
          </a>
          <p>{messages.widgetSetup}</p>
        </li>
        <li class="space-y-1">
          <a
            class="font-medium underline underline-offset-4"
            href="https://dash.cloudflare.com/?to=/:account/workers-and-pages"
          >
            {messages.manageWorker}
          </a>
          <p>{messages.secretSetup}</p>
        </li>
      </ol>

      <form
        method="POST"
        action="?/prepare"
        class="workspace-section space-y-3"
      >
        <input type="hidden" name="csrfToken" value={data.csrfToken} />
        <div class="admin-section-header">
          <h2>{messages.prepare}</h2>
        </div>
        <div class="space-y-1">
          <label for="site-key" class="block font-medium">
            {messages.siteKey}
          </label>
          <input
            id="site-key"
            name="siteKey"
            disabled={data.demoGuest}
            value={data.siteKey}
            maxlength="32"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            required
            aria-describedby="site-key-hint"
            class="admin-control w-full font-mono"
          />
          <p id="site-key-hint" class="text-sm">{messages.siteKeyHint}</p>
        </div>
        <div class="admin-form-footer">
          <button
            disabled={data.demoGuest}
            type="submit"
            class="admin-button admin-button-primary"
          >
            {messages.prepare}
          </button>
        </div>
      </form>
    {/if}

    {#if data.enabled}
      <details class="workspace-section space-y-3">
        <summary class="cursor-pointer font-semibold">
          {messages.disable}
        </summary>
        <p class="text-sm">{messages.rotate}</p>
        <form method="POST" action="?/disable" class="admin-form-footer">
          <input type="hidden" name="csrfToken" value={data.csrfToken} />
          <button disabled={data.demoGuest} type="submit" class="admin-button">
            {messages.disable}
          </button>
        </form>
      </details>
    {/if}
  </div>
</div>
