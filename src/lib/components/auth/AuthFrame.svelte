<script lang="ts">
  import type { Snippet } from 'svelte';
  import Brand from '$lib/components/Brand.svelte';

  let {
    title,
    description,
    children,
  }: { title: string; description: string; children: Snippet } = $props();
</script>

<header class="auth-header">
  <div class="auth-bar"><Brand href="/" /></div>
</header>
<main class="auth-main" aria-labelledby="auth-title">
  <header class="auth-heading">
    <h1 id="auth-title">{title}</h1>
    <p>{description}</p>
  </header>
  <div class="auth-content">{@render children()}</div>
</main>

<style>
  .auth-header {
    border-block-end: 1px solid var(--ui-border);
  }

  .auth-bar {
    display: flex;
    min-block-size: 4rem;
    max-inline-size: 80rem;
    margin-inline: auto;
    padding-inline: clamp(1rem, 3.28vw, 2.625rem);
    align-items: center;
  }

  .auth-bar :global(.brand-lockup) {
    min-block-size: 2.75rem;
    gap: 0.55rem;
    font-size: 0.9375rem;
  }

  .auth-bar :global(.brand-lockup img) {
    inline-size: 2rem;
    block-size: 2rem;
  }

  .auth-main {
    inline-size: min(100%, 34rem);
    margin-inline: auto;
    padding: clamp(2rem, 7vw, 4.5rem) 1rem 3rem;
  }

  .auth-heading {
    margin-block-end: 1.25rem;
  }

  h1 {
    font-size: clamp(1.75rem, 3.4vw, 2rem);
    font-weight: 720;
    line-height: 1.18;
    letter-spacing: -0.045em;
  }

  .auth-heading p {
    margin-block-start: 0.5rem;
    color: var(--ui-text-muted);
    line-height: 1.55;
  }

  .auth-content {
    border-block-start: 1px solid var(--ui-border);
    padding-block-start: 1.25rem;
  }

  .auth-content :global(details:not(.sole-method)) {
    border-block-start: 1px solid var(--ui-border);
    padding-block-start: 0.5rem;
  }

  .auth-content :global(summary) {
    min-block-size: 2.75rem;
    padding-block: 0.5rem;
    color: var(--ui-link);
    font-weight: 620;
    cursor: pointer;
  }

  .auth-content :global([role='alert']) {
    line-height: 1.5;
  }

  @media (max-width: 767px) {
    .auth-bar {
      min-block-size: 3.5rem;
    }
  }
</style>
