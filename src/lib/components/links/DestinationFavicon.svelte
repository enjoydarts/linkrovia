<script lang="ts">
  import Globe from '@lucide/svelte/icons/globe';
  import { destinationFaviconUrl } from '$lib/links/destination-favicon-client';

  let {
    destinationUrl,
    enabled = false,
  }: {
    destinationUrl: string;
    enabled?: boolean;
  } = $props();
  let src = $derived(destinationFaviconUrl(destinationUrl, enabled));
  let loadedSrc = $state<string | null>(null);
  let failedSrc = $state<string | null>(null);
</script>

<span class="destination-favicon" aria-hidden="true">
  {#if !src || loadedSrc !== src || failedSrc === src}
    <Globe size={15} aria-hidden="true" />
  {/if}
  {#if src && failedSrc !== src}
    {#key src}
      <img
        referrerpolicy="no-referrer"
        {src}
        alt=""
        width="16"
        height="16"
        loading="lazy"
        decoding="async"
        class:pending={loadedSrc !== src}
        {@attach (image) => {
          if (image.complete && image.currentSrc) {
            if (image.naturalWidth > 0) loadedSrc = image.getAttribute('src');
            else failedSrc = image.getAttribute('src');
          }
        }}
        onload={({ currentTarget }) =>
          (loadedSrc = currentTarget.getAttribute('src'))}
        onerror={({ currentTarget }) =>
          (failedSrc = currentTarget.getAttribute('src'))}
      />
    {/key}
  {/if}
</span>

<style>
  .destination-favicon {
    display: inline-grid;
    inline-size: 24px;
    block-size: 24px;
    flex: none;
    place-items: center;
    color: var(--ui-text-muted);
  }
  .destination-favicon > :global(svg),
  img {
    grid-area: 1 / 1;
  }
  img {
    object-fit: contain;
  }
  .pending {
    opacity: 0;
  }
</style>
