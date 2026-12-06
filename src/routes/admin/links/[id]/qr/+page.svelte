<script lang="ts">
  import Download from '@lucide/svelte/icons/download';
  import { brand } from '$lib/brand';
  import { uiMessages } from '$lib/i18n/locale';
  import type { PageProps } from './$types';
  import { qrMessages } from './messages';
  let { data }: PageProps = $props();
  let m = $derived(qrMessages(data.locale));
  let base = $derived(`/admin/links/${encodeURIComponent(data.link.id)}/qr`);
</script>

<svelte:head><title>{m.title} · {brand.name}</title></svelte:head>
<div class="qr-page">
  <p class="text-sm text-muted">{m.description}</p>
  {#if data.url}
    <div class="qr-workspace">
      <div class="qr-preview">
        <img
          src={`${base}/image/svg`}
          alt={m.preview}
          width="280"
          height="280"
        />
      </div>
      <div class="qr-actions">
        <div>
          <h2 class="text-sm font-semibold">{m.url}</h2>
          <p class="mt-1 wrap-anywhere text-sm text-muted">{data.url}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <a
            href={`${base}/image/svg`}
            download
            class="admin-button admin-button-primary"
          >
            <Download size={15} aria-hidden="true" />
            {m.downloadSvg}
          </a>
          <a href={`${base}/image/png`} download class="admin-button">
            <Download size={15} aria-hidden="true" />
            {m.downloadPng}
          </a>
        </div>
      </div>
    </div>
  {:else if data.canCreate}
    <form method="POST" action="?/create">
      <input type="hidden" name="csrfToken" value={data.csrfToken} />
      <button type="submit" class="admin-button admin-button-primary">
        {m.create}
      </button>
    </form>
  {:else}
    <p class="text-sm text-muted">
      {uiMessages(data.locale).demo.settingsReadOnly}
    </p>
  {/if}
</div>

<style>
  .qr-page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
  }
  .qr-workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: center;
    gap: 1.25rem;
  }
  .qr-preview {
    inline-size: min(100%, 15.5rem);
    padding: 0.75rem;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    background: white;
  }
  .qr-preview img {
    block-size: auto;
    inline-size: 100%;
  }
  .qr-actions {
    display: grid;
    align-content: start;
    gap: 1rem;
    min-inline-size: 0;
  }
  @media (min-width: 600px) {
    .qr-workspace {
      grid-template-columns: 15.5rem minmax(0, 1fr);
      gap: 2rem;
    }
  }
</style>
