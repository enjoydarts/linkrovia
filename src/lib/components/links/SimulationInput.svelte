<script lang="ts">
  import { onMount, tick } from 'svelte';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import type { Locale } from '$lib/i18n/locale';
  import {
    loadSimulationPresets,
    searchSimulationPresets,
    type SimulationField,
    type SimulationPreset,
  } from '$lib/links/simulation-presets';

  let {
    name,
    locale,
    country,
    value,
    placeholder,
    maxlength,
    invalid,
    messages,
    onvalue,
  }: {
    name: SimulationField;
    locale: Locale;
    country: string;
    value: string;
    placeholder: string;
    maxlength: number;
    invalid?: boolean;
    messages: {
      choosePreset: string;
      searchPresets: string;
      loadingPresets: string;
      noPresets: string;
      morePresets: string;
      presetLoadError: string;
    };
    onvalue: (value: string, selected: boolean) => void;
  } = $props();

  let id = $derived(`simulate-${name}`);
  let trigger: HTMLButtonElement;
  let field: HTMLInputElement;
  let search: HTMLInputElement | undefined = $state();
  let ready = $state(false);
  let open = $state(false);
  let query = $state('');
  let active = $state(-1);
  let presets = $state.raw<SimulationPreset[]>();
  let loadedLocale: Locale | undefined;
  let loadingError = $state(false);
  let { options, more } = $derived(
    searchSimulationPresets(
      presets ?? [],
      query,
      name === 'region' ? country : '',
      60,
    ),
  );

  onMount(() => {
    ready = true;
  });

  function close(restoreFocus = false) {
    open = false;
    active = -1;
    if (restoreFocus) trigger.focus();
  }

  async function show() {
    const requestedLocale = locale;
    open = true;
    query = '';
    active = -1;
    if (loadedLocale !== requestedLocale) presets = undefined;
    loadingError = false;
    await tick();
    search?.focus();

    if (presets) return;
    try {
      presets = await loadSimulationPresets(name, requestedLocale);
      loadedLocale = requestedLocale;
    } catch {
      loadingError = true;
    }
  }

  function choose(preset: SimulationPreset) {
    onvalue(preset.value, true);
    close();
    field.focus();
  }

  async function searchKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!options.length) return;
      active =
        event.key === 'ArrowDown'
          ? Math.min(active + 1, options.length - 1)
          : active < 0
            ? options.length - 1
            : Math.max(active - 1, 0);
      await tick();
      document.getElementById(`${id}-option-${active}`)?.scrollIntoView({
        block: 'nearest',
      });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const preset = options[active];
      if (preset) choose(preset);
    }
  }
</script>

<div
  class="preset-field"
  onfocusout={(event) => {
    if (
      open &&
      !event.currentTarget.contains(event.relatedTarget as Node | null)
    )
      close();
  }}
>
  <input
    {id}
    {name}
    {placeholder}
    {value}
    {maxlength}
    bind:this={field}
    spellcheck="false"
    autocomplete="off"
    aria-invalid={invalid || undefined}
    aria-describedby={invalid ? `${id}-error` : undefined}
    class="admin-control w-full preset-value"
    onfocus={() => close()}
    oninput={(event) => onvalue(event.currentTarget.value, false)}
  />
  <button
    type="button"
    class="preset-trigger"
    bind:this={trigger}
    disabled={!ready}
    aria-labelledby={`${id}-label ${id}-trigger`}
    aria-expanded={open}
    aria-controls={open ? `${id}-panel` : undefined}
    title={messages.choosePreset}
    onclick={() => (open ? close() : void show())}
    onkeydown={(event) => {
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        close();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (open) search?.focus();
        else void show();
      }
    }}
  >
    <ChevronDown size={16} aria-hidden="true" />
    <span class="sr-only" id={`${id}-trigger`}>{messages.choosePreset}</span>
  </button>

  {#if open}
    <div
      id={`${id}-panel`}
      class={['preset-panel', { trailing: name === 'language' }]}
    >
      <input
        bind:this={search}
        bind:value={query}
        type="search"
        role="combobox"
        aria-label={messages.searchPresets}
        aria-autocomplete="list"
        aria-expanded={options.length > 0}
        aria-controls={`${id}-options`}
        aria-activedescendant={options[active]
          ? `${id}-option-${active}`
          : undefined}
        placeholder={messages.searchPresets}
        autocomplete="off"
        spellcheck="false"
        class="admin-control w-full"
        oninput={() => (active = -1)}
        onkeydown={searchKeydown}
      />
      {#if loadingError}
        <p role="status" class="preset-status">{messages.presetLoadError}</p>
      {:else if !presets}
        <p role="status" class="preset-status">{messages.loadingPresets}</p>
      {:else if !options.length}
        <p role="status" class="preset-status">{messages.noPresets}</p>
      {/if}
      <ul
        id={`${id}-options`}
        role="listbox"
        aria-labelledby={`${id}-label`}
        class="preset-options"
        hidden={!options.length}
      >
        {#each options as preset, index (preset.value)}
          <!-- svelte-ignore a11y_click_events_have_key_events (The search combobox handles keyboard selection.) -->
          <li
            id={`${id}-option-${index}`}
            role="option"
            aria-selected={index === active}
            onmousedown={(event) => event.preventDefault()}
            onclick={() => choose(preset)}
          >
            <span>{preset.label}</span>
            {#if name !== 'userAgent'}
              <code class="text-xs text-muted">{preset.value}</code>
            {/if}
          </li>
        {/each}
      </ul>
      {#if more}
        <p class="preset-status">{messages.morePresets}</p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .preset-field {
    position: relative;
  }
  .preset-value {
    padding-inline-end: 3.15rem;
  }
  .preset-trigger {
    position: absolute;
    inset-block: 1px;
    inset-inline-end: 1px;
    display: grid;
    place-items: center;
    inline-size: 2.75rem;
    border-inline-start: 1px solid var(--ui-border);
    border-start-end-radius: var(--ui-radius-sm);
    border-end-end-radius: var(--ui-radius-sm);
    color: var(--ui-text-muted);
  }
  .preset-trigger:hover,
  .preset-trigger[aria-expanded='true'] {
    background: var(--ui-accent-surface);
    color: var(--ui-text);
  }
  .preset-panel {
    position: absolute;
    inset-block-start: calc(100% + 0.25rem);
    inset-inline-start: 0;
    z-index: 20;
    inline-size: max(100%, 14rem);
    padding: 0.375rem;
    border: 1px solid var(--ui-control-border);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface);
  }
  .preset-panel.trailing {
    inset-inline: auto 0;
  }
  .preset-options {
    max-block-size: min(16rem, 40dvh);
    overflow-y: auto;
    overscroll-behavior: contain;
    margin-block-start: 0.25rem;
  }
  .preset-options li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-block-size: 2rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--ui-radius-sm);
    cursor: pointer;
  }
  .preset-options li:hover,
  .preset-options li[aria-selected='true'] {
    background: var(--ui-accent-surface);
  }
  .preset-options code {
    flex-shrink: 0;
  }
  .preset-status {
    padding: 0.375rem 0.5rem;
    color: var(--ui-text-muted);
    font-size: 0.75rem;
  }
</style>
