<script lang="ts">
  import DemoSettingsNotice from '../DemoSettingsNotice.svelte';
  import { brand } from '$lib/brand';
  import { adminInviteMessages } from '$lib/i18n/admin-invites';
  import { messagesFor } from '$lib/i18n/locale';
  import '../../admin-context.css';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let m = $derived(adminInviteMessages[data.locale]);
  let messages = $derived(messagesFor(data.locale));
  let format = $derived(
    new Intl.DateTimeFormat(data.locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: data.timeZone,
    }),
  );
  let copied = $state(false);

  async function copyInvite(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      document.getElementById('invite-url')?.focus();
    }
  }
</script>

<svelte:head><title>{m.title} · {brand.name}</title></svelte:head>
<div class="workspace-page">
  <header class="context-header">
    <h1>{m.title}</h1>
    <p>{m.intro}</p>
    {#if data.demoGuest}
      <DemoSettingsNotice locale={data.locale} />
    {:else if data.available}
      <a href="#invite-admin" class="admin-button admin-button-primary">
        {m.invite}
      </a>
    {/if}
  </header>

  <div class="admin-section-stack">
    {#if form?.inviteUrl}
      {@const url = form.inviteUrl}
      <section class="workspace-notice workspace-notice-accent space-y-3">
        <label for="invite-url" class="block font-medium">{m.link}</label>
        <p id="invite-help" class="text-sm text-muted">{m.share}</p>
        <input
          id="invite-url"
          type="text"
          class="admin-control block w-full max-w-2xl"
          value={url}
          readonly
          aria-describedby="invite-help"
          onfocus={(event) => event.currentTarget.select()}
        />
        <button
          type="button"
          class="admin-button"
          onclick={() => copyInvite(url)}
        >
          {m.copy}
        </button>
        <span role="status">{copied ? m.copied : ''}</span>
      </section>
    {/if}

    {#if data.available}
      <form
        id="invite-admin"
        method="POST"
        action="?/invite"
        aria-labelledby="invite-admin-heading"
        class="workspace-section scroll-mt-24 space-y-3"
      >
        <input type="hidden" name="csrfToken" value={data.csrfToken} />
        <div class="admin-section-header">
          <h2 id="invite-admin-heading">{m.invite}</h2>
        </div>
        <label for="email" class="block font-medium">
          {messages['auth.email']}
        </label>
        <input
          id="email"
          name="email"
          disabled={data.demoGuest}
          type="email"
          required
          autocomplete="off"
          maxlength="254"
          class="admin-control block w-full max-w-2xl"
        />
        <div class="admin-form-footer">
          {#if form?.code}
            <p role="alert" class="text-negative">
              {form.code === 'duplicate'
                ? m.duplicate
                : messages['error.invalid_input']}
            </p>
          {/if}
          <button
            disabled={data.demoGuest}
            type="submit"
            class="admin-button admin-button-primary"
          >
            {m.invite}
          </button>
        </div>
      </form>
    {:else}
      <p role="alert">{messages['passkey.unavailable']}</p>
    {/if}

    <section
      class="workspace-section space-y-3"
      aria-labelledby="admin-members"
    >
      <div class="admin-section-header">
        <h2 id="admin-members">{m.admins}</h2>
      </div>
      {#if data.admins.length}
        <ul class="workspace-rows">
          {#each data.admins as admin (admin.id)}
            <li class="flex flex-wrap items-center justify-between gap-3 py-2">
              <p class="min-w-0 break-all">{admin.email}</p>
              {#if admin.disabled_at !== null}
                <span class="text-muted">{m.disabled}</span>
              {:else}
                <form
                  method="POST"
                  action="?/disable"
                  onsubmit={(event) => {
                    if (!window.confirm(m.confirmDisable + '\n' + admin.email))
                      event.preventDefault();
                  }}
                >
                  <input
                    type="hidden"
                    name="csrfToken"
                    value={data.csrfToken}
                  />
                  <input type="hidden" name="id" value={admin.id} />
                  <button
                    disabled={data.demoGuest}
                    type="submit"
                    class="admin-button admin-button-danger"
                    aria-label={m.disable + ' · ' + admin.email}
                  >
                    {m.disable}
                  </button>
                </form>
              {/if}
            </li>
          {/each}
        </ul>
      {:else}
        <p class="text-muted">{m.noAdmins}</p>
      {/if}
    </section>
    <section
      class="workspace-section space-y-3"
      aria-labelledby="admin-pending"
    >
      <div class="admin-section-header">
        <h2 id="admin-pending">{m.pending}</h2>
      </div>
      {#if data.invitations.length}
        <ul class="workspace-rows">
          {#each data.invitations as invitation (invitation.id)}
            <li class="flex flex-wrap items-center justify-between gap-3 py-2">
              <div class="min-w-0 break-all">
                <p>{invitation.email}</p>
                <p class="text-sm text-muted">
                  {m.expires}
                  <time
                    datetime={new Date(
                      invitation.expires_at * 1000,
                    ).toISOString()}
                  >
                    {format.format(invitation.expires_at * 1000)}
                  </time>
                </p>
              </div>
              <form method="POST" action="?/revoke">
                <input type="hidden" name="csrfToken" value={data.csrfToken} />
                <input type="hidden" name="id" value={invitation.id} />
                <button
                  disabled={data.demoGuest}
                  type="submit"
                  class="admin-button"
                  aria-label={m.revoke + ' · ' + invitation.email}
                >
                  {m.revoke}
                </button>
              </form>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="text-muted">{m.noInvites}</p>
      {/if}
    </section>
  </div>
</div>
