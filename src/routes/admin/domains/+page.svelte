<script lang="ts">
  import { brand } from '$lib/brand';
  import '../admin-context.css';
  import { domainMessages } from './messages';
  import type { PageProps } from './$types';
  let { data, form }: PageProps = $props();
  let m = $derived(domainMessages(data.locale));
</script>

<svelte:head><title>{m.domains} · {brand.name}</title></svelte:head>
<div class="workspace-page">
  <header class="context-header">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1>{m.domains}</h1>
        <p>{m.listHelp}</p>
      </div>
      {#if data.isOwner}
        <a href="#add-domain" class="admin-button admin-button-primary">
          {m.addDomain}
        </a>
      {/if}
    </div>
  </header>
  <div class="admin-section-stack">
    <ul class="workspace-rows" aria-label={m.domains}>
      {#each data.domains as domain (domain.id)}
        <li class="flex flex-wrap items-center justify-between gap-3 py-2">
          <div class="min-w-0">
            {#if domain.hostname === data.managementHostname}
              <a
                class="break-all font-medium text-link underline"
                href={'https://' + domain.hostname}
              >
                {domain.hostname}
              </a>
            {:else}<span class="break-all font-medium">
                {domain.hostname}
              </span>{/if}
            {#if domain.hostname === data.managementHostname}<span
                class="ml-2 text-xs text-muted"
              >
                {m.management}
              </span>{/if}
          </div>
          <div class="flex flex-wrap items-center gap-3 text-sm">
            <span class="text-muted">
              {m.connection}: {m.statuses[domain.connectionStatus] ??
                domain.connectionStatus}
            </span>
            {#if data.isOwner && domain.hostname !== data.managementHostname}<a
                class="admin-button"
                aria-label={`${m.manage}: ${domain.hostname}`}
                href={'/admin/domains/' +
                  encodeURIComponent(domain.id) +
                  '/connect'}
              >
                {m.manage}
              </a>{/if}
          </div>
        </li>
      {:else}<li class="py-3">{m.none}</li>{/each}
    </ul>
    {#if data.isOwner}
      <section class="workspace-section space-y-4" aria-labelledby="add-domain">
        <h2 id="add-domain" class="scroll-mt-24">
          {m.addDomain}
        </h2>
        <p class="text-sm">{m.addHelp}</p>
        <form method="POST" class="space-y-4">
          <input type="hidden" name="csrfToken" value={data.csrfToken} />
          <div class="workspace-fields space-y-2">
            <label for="hostname" class="block font-medium">{m.hostname}</label>
            <input
              id="hostname"
              name="hostname"
              type="text"
              required
              autocomplete="off"
              placeholder="links.example.com"
              value={form?.hostname ?? ''}
              class="admin-control w-full"
            />
          </div>
          {#if form?.code}<p role="alert" class="text-negative">
              {m.errors[form.code] ?? m.error}
            </p>{/if}
          <button type="submit" class="admin-button admin-button-primary">
            {m.addDomain}
          </button>
        </form>
      </section>
    {:else}<p class="workspace-notice text-sm" role="note">
        {m.readOnly}
      </p>{/if}
  </div>
</div>
