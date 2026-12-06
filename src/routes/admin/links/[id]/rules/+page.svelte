<script lang="ts">
  import { brand } from '$lib/brand';
  import RuleEditor from './RuleEditor.svelte';
  import { ruleMessages } from './messages';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let m = $derived(ruleMessages(data.locale));
</script>

<svelte:head><title>{m.title} · {brand.name}</title></svelte:head>

<div class="admin-section-stack">
  <div class="space-y-2 text-sm text-muted">
    <p>{m.help}</p>
    <p>{m.visitorHelp}</p>
  </div>
  {#if form?.saved}
    <p role="status" class="text-sm text-positive">{m.saved}</p>
  {/if}

  {#if !data.canEditLink}
    {#if data.rules.length}
      <ol class="read-only-rules">
        {#each data.rules as rule, index (rule.id)}
          <li>
            <h2>{m.rule.replace('{position}', String(index + 1))}</h2>
            <span class="text-muted">
              {rule.active ? m.enabled : m.disabled}
            </span>
            <p>{m.destination}: {rule.destinationUrl}</p>
            <ul>
              {#each rule.conditions as condition (condition)}<li>
                  {m[condition.type]}: {condition.value}
                </li>{/each}
            </ul>
          </li>
        {/each}
      </ol>
    {:else}<p class="text-sm text-muted">{m.empty}</p>{/if}
  {:else}
    {#key `${data.linkId}:${data.updatedAt}`}
      <RuleEditor {data} {form} />
    {/key}
  {/if}
</div>

<style>
  .read-only-rules {
    border-block-start: 1px solid var(--ui-border);
    font-size: 0.875rem;
  }
  .read-only-rules > li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.375rem 0.75rem;
    padding-block: 0.875rem;
    border-block-end: 1px solid var(--ui-border);
    overflow-wrap: anywhere;
  }
  .read-only-rules h2 {
    font-weight: 650;
  }
  .read-only-rules p,
  .read-only-rules ul {
    grid-column: 1 / -1;
  }
  .read-only-rules ul {
    display: flex;
    flex-wrap: wrap;
    color: var(--ui-text-muted);
    column-gap: 0.75rem;
  }
</style>
