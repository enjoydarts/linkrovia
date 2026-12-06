<script lang="ts">
  import Globe from '@lucide/svelte/icons/globe';
  import {
    destinationFaviconOrigin,
    watchDestinationFavicon,
  } from '$lib/links/destination-favicon-client';

  let {
    destinationUrl,
    enabled = false,
  }: { destinationUrl: string; enabled?: boolean } = $props();
  let origin = $derived(
    enabled ? destinationFaviconOrigin(destinationUrl) : null,
  );
  let loaded = $state<{ origin: string; src: string } | null>(null);

  function observeIcon(element: HTMLSpanElement, target: string | null) {
    if (!target) return;
    const origin = target;
    let unwatch: (() => void) | undefined;
    let src: string | undefined;
    let waitingForVisibility = true;

    function load() {
      if (!waitingForVisibility) return;
      waitingForVisibility = false;
      unwatch = watchDestinationFavicon(origin, (image) => {
        if (!image) return;
        src = URL.createObjectURL(image);
        loaded = { origin, src };
      });
    }

    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver === 'undefined') {
      load();
    } else {
      observer = new IntersectionObserver((entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        observer?.disconnect();
        load();
      });
      observer.observe(element);
    }

    return () => {
      waitingForVisibility = false;
      observer?.disconnect();
      unwatch?.();
      if (!src) return;
      URL.revokeObjectURL(src);
      if (loaded?.src === src) loaded = null;
    };
  }
</script>

<span
  class="destination-favicon"
  aria-hidden="true"
  {@attach (element) => observeIcon(element, origin)}
>
  {#if loaded && loaded.origin === origin}
    <img
      src={loaded.src}
      alt=""
      width="16"
      height="16"
      onerror={({ currentTarget }) => {
        if (loaded?.src === currentTarget.getAttribute('src')) loaded = null;
      }}
    />
  {:else}
    <Globe size={15} aria-hidden="true" />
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
  img {
    object-fit: contain;
  }
</style>
