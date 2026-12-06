<script lang="ts">
  import { brand } from '$lib/brand';
  import DestinationFavicon from '$lib/components/links/DestinationFavicon.svelte';
  import SimulationInput from '$lib/components/links/SimulationInput.svelte';
  import { countryCodes } from '$lib/links/country-codes';
  import type { SimulationField } from '$lib/links/simulation-presets';
  import { simulationMessages } from './messages';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let m = $derived(simulationMessages(data.locale));
  const fields = [
    { name: 'userAgent', placeholder: 'Mozilla/5.0 …' },
    { name: 'country', placeholder: 'JP' },
    { name: 'region', placeholder: 'JP-13' },
    { name: 'language', placeholder: 'ja' },
  ] as const;
  let result = $derived(form?.result);
  let values = $derived(
    form?.values ?? { userAgent: '', country: '', region: '', language: '' },
  );
  let regionCountry = $derived(values.country.trim().toUpperCase());
  let regionFilter = $derived(
    countryCodes.includes(regionCountry) ? regionCountry : '',
  );

  function updateVisitor(
    name: SimulationField,
    value: string,
    selected: boolean,
  ) {
    const country =
      name === 'region' && selected && !values.country.trim()
        ? value.split('-')[0]
        : values.country;
    values = { ...values, country, [name]: value };
  }
</script>

<svelte:head><title>{m.title} · {brand.name}</title></svelte:head>

<div class="simulation-workspace">
  <form
    method="POST"
    aria-describedby="simulation-help"
    class="simulation-form"
  >
    <p id="simulation-help" class="text-sm text-muted">{m.help}</p>
    <input type="hidden" name="csrfToken" value={data.csrfToken} />
    {#if form?.invalidFields?.length}
      <p role="alert" class="text-sm text-negative">{m.invalid}</p>
    {/if}
    <div class="visitor-fields">
      {#each fields as { name, placeholder } (name)}
        {@const invalid = form?.invalidFields?.includes(name)}
        <div class={['space-y-1.5', { 'user-agent': name === 'userAgent' }]}>
          <label
            id="simulate-{name}-label"
            for="simulate-{name}"
            class="block text-sm font-medium"
          >
            {m[name]}
          </label>
          <SimulationInput
            {name}
            {placeholder}
            locale={data.locale}
            country={regionFilter}
            value={values[name]}
            maxlength={data.limits[name]}
            {invalid}
            messages={m}
            onvalue={(value, selected) => updateVisitor(name, value, selected)}
          />
          {#if invalid}
            <p id="simulate-{name}-error" class="text-sm text-negative">
              {m[`${name}Error`]}
            </p>
          {/if}
        </div>
      {/each}
    </div>
    <div class="admin-form-footer">
      <button type="submit" class="admin-button admin-button-primary">
        {m.run}
      </button>
    </div>
  </form>

  {#if result}
    <section aria-labelledby="simulation-result" class="result">
      <header class="admin-section-header">
        <h2 id="simulation-result">{m.result}</h2>
      </header>
      <dl>
        <div>
          <dt class="font-medium">{m.redirectStatus}</dt>
          <dd>{form?.redirectStatus ?? m.noRedirect}</dd>
        </div>
        {#if result.destinationUrl}
          <div>
            <dt class="font-medium">{m.destination}</dt>
            <dd class="destination-result">
              {#if data.destinationIconsEnabled}
                <DestinationFavicon
                  destinationUrl={result.destinationUrl}
                  enabled
                />
              {/if}
              <code>{result.destinationUrl}</code>
            </dd>
          </div>
        {/if}
        <div>
          <dt class="font-medium">{m.reason}</dt>
          <dd>
            {#each result.reasonCodes as code (code)}
              <p>{m[code as keyof typeof m] ?? code}</p>
            {/each}
          </dd>
        </div>
        {#if result.matchedRuleId}
          <div>
            <dt class="font-medium">{m.matchedRule}</dt>
            <dd><code>{result.matchedRuleId}</code></dd>
          </div>
        {/if}
      </dl>
    </section>
  {/if}
</div>

<style>
  .simulation-workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 1.5rem 2rem;
    font-size: 0.875rem;
  }
  .simulation-form {
    display: grid;
    gap: 1rem;
    max-inline-size: 45rem;
  }
  .visitor-fields {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.875rem;
  }
  .user-agent {
    grid-column: 1 / -1;
  }
  .result {
    min-inline-size: 0;
    padding-block-start: 1rem;
    border-block-start: 1px solid var(--ui-border);
  }
  .result dl {
    margin-block-start: 0.5rem;
  }
  .result dl div {
    padding-block: 0.625rem;
    border-block-end: 1px solid var(--ui-border);
  }
  .result dd {
    margin-block-start: 0.25rem;
    overflow-wrap: anywhere;
  }
  .destination-result {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  @media (min-width: 960px) {
    .simulation-workspace {
      grid-template-columns: minmax(0, 3fr) minmax(15rem, 2fr);
    }
    .result {
      padding-block-start: 0;
      padding-inline-start: 2rem;
      border-block-start: 0;
      border-inline-start: 1px solid var(--ui-border);
    }
  }
  @media (max-width: 540px) {
    .visitor-fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
