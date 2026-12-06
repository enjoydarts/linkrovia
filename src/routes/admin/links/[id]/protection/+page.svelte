<script lang="ts">
  import { brand } from '$lib/brand';
  import { messagesFor } from '$lib/i18n/locale';
  import { linkMessages } from '$lib/i18n/links';
  import { protectionMessages } from '$lib/i18n/protection';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let m = $derived(protectionMessages(data.locale));
  let common = $derived(messagesFor(data.locale));
  let link = $derived(linkMessages(data.locale));
  let message = $derived(
    form?.code === 'stale_link'
      ? link.conflict
      : form?.code === 'temporary_redirect'
        ? m.temporaryRedirect
        : form?.code === 'password_required'
          ? m.passwordHelp
          : form?.code === 'rate_limit'
            ? common['error.rate_limit']
            : form?.code === 'trial_unavailable'
              ? common['error.unavailable']
              : form?.code
                ? common['error.invalid_input']
                : null,
  );
</script>

<svelte:head><title>{m.title} · {brand.name}</title></svelte:head>
<div class="admin-section-stack protection-settings">
  {#if data.demoGuest}
    <p class="text-muted">{m.demoTrial}</p>
    {#if data.trialUrl}
      <p>
        <a
          class="text-link underline"
          href={data.trialUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {m.openTrial}
        </a>
      </p>
    {/if}
  {/if}
  {#if !data.demoGuest && (data.link.redirectType === 301 || data.link.redirectType === 308)}
    <p class="notice">{m.temporaryRedirect}</p>
  {/if}
  {#if data.link.consumedAt !== null}<p class="notice">
      {m.alreadyRedeemed}
    </p>{/if}
  <form method="POST" class="protection-form">
    <input type="hidden" name="csrfToken" value={data.csrfToken} />
    <input type="hidden" name="updatedAt" value={data.link.updatedAt} />
    <label class="block space-y-2">
      <span class="block font-medium">{m.title}</span>
      <select name="mode" class="admin-control w-full">
        <option value="none" selected={data.link.protectionMode === 'none'}>
          {m.none}
        </option>
        <option
          value="password"
          selected={data.link.protectionMode === 'password'}
        >
          {m.password}
        </option>
        <option
          value="one_time"
          selected={data.link.protectionMode === 'one_time'}
        >
          {m.oneTime}
        </option>
        <option
          value="password_one_time"
          selected={data.link.protectionMode === 'password_one_time'}
        >
          {m.passwordOneTime}
        </option>
      </select>
    </label>
    <div class="password-options space-y-3">
      <label class="block space-y-2">
        <span class="block font-medium">{m.password}</span>
        <input
          name="password"
          type="password"
          autocomplete="new-password"
          maxlength="128"
          minlength="12"
          aria-describedby="password-help"
          class="admin-control w-full"
        />
      </label>
      <p id="password-help" class="text-muted">
        {m.passwordHelp}
        {m.paidNote}
      </p>
    </div>
    {#if message}<p role="alert" class="text-negative">
        {message}
      </p>{/if}
    {#if form?.saved}<p role="status" class="text-positive">{m.saved}</p>{/if}
    <div class="admin-form-footer">
      <button type="submit" class="admin-button admin-button-primary">
        {link.save}
      </button>
    </div>
  </form>
</div>

<style>
  .protection-settings {
    max-inline-size: 45rem;
    font-size: 0.875rem;
  }
  .protection-form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.125rem;
  }
  .notice {
    padding: 0.75rem;
    border-radius: var(--ui-radius-sm);
    background: var(--ui-warning-surface);
  }
  .protection-form:not(
      :has(option:is([value='password'], [value='password_one_time']):checked)
    )
    .password-options {
    display: none;
  }
</style>
