<script lang="ts">
  import { brand } from '$lib/brand';
  import LinkForm from '$lib/components/links/LinkForm.svelte';
  import ScreenshotDetail from '$lib/components/links/ScreenshotDetail.svelte';
  import { linkExtra, linkMessages } from '$lib/i18n/links';
  import { protectionMessages } from '$lib/i18n/protection';
  import type { PageProps } from './$types';
  let { data, form }: PageProps = $props();
  let m = $derived(linkMessages(data.locale));
  let x = $derived(linkExtra(data.locale));
  let protection = $derived(protectionMessages(data.locale));
</script>

<svelte:head><title>{m.edit} · {brand.name}</title></svelte:head>
<div class="admin-section-stack link-settings">
  {#if form?.code === 'temporary_redirect'}
    <p role="alert" class="link-warning">
      {protection.temporaryRedirect}
    </p>
  {/if}
  {#if data.demoGuest && !data.canEditLink && data.link}
    <dl class="demo-details">
      <div>
        <dt>{m.destination}</dt>
        <dd>{data.link.destinationUrl}</dd>
      </div>
      <div>
        <dt>{m.status}</dt>
        <dd>{data.link.isActive ? m.active : m.inactive}</dd>
      </div>
      <div>
        <dt>{m.tag}</dt>
        <dd>{data.link.tags.join(', ') || '—'}</dd>
      </div>
    </dl>
  {:else}
    <LinkForm
      formAction="?/save"
      locale={data.locale}
      csrfToken={data.csrfToken}
      domains={data.domains}
      destinationIconsEnabled={data.destinationIconsEnabled}
      link={data.link}
      timeZone={data.timeZone}
      error={form?.code === 'temporary_redirect' ? undefined : form?.code}
      values={form && 'values' in form ? form.values : undefined}
    />
    {#if data.link && !data.demoGuest}
      {#key data.link.id}
        <ScreenshotDetail
          id={data.link.id}
          csrfToken={data.csrfToken}
          locale={data.locale}
          timeZone={data.timeZone}
          initial={data.screenshot}
        />
      {/key}
      <details class="delete-link">
        <summary>{x.deleteHelp}</summary>
        <form method="POST" action="?/remove" class="space-y-4">
          <input type="hidden" name="csrfToken" value={data.csrfToken} />
          <input
            type="hidden"
            name="updatedAt"
            value={form && 'values' in form && form.values
              ? form.values.updatedAt
              : data.link.updatedAt}
          />
          <label class="flex items-center gap-2">
            <input type="checkbox" required />{x.confirmDelete}
          </label>
          <button type="submit" class="admin-button admin-button-danger">
            {m.remove}
          </button>
        </form>
      </details>
    {/if}
  {/if}
</div>

<style>
  .link-settings {
    max-inline-size: 45rem;
    font-size: 0.875rem;
  }
  .link-warning {
    padding: 0.75rem;
    border-radius: var(--ui-radius-sm);
    color: var(--ui-negative);
    background: var(--ui-negative-surface);
  }
  .demo-details div {
    display: grid;
    grid-template-columns: minmax(6rem, 1fr) minmax(0, 3fr);
    gap: 0.375rem 1rem;
    padding-block: 0.75rem;
    border-block-end: 1px solid var(--ui-border);
  }
  .demo-details dt {
    color: var(--ui-text-muted);
  }
  .demo-details dd {
    overflow-wrap: anywhere;
  }
  .delete-link {
    border-block-start: 1px solid var(--ui-border);
  }
  .delete-link summary {
    min-block-size: 2.75rem;
    padding-block: 0.75rem;
    color: var(--ui-negative);
    font-weight: 600;
    cursor: pointer;
  }
  @media (max-width: 440px) {
    .demo-details div {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
