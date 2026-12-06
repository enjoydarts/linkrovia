<script lang="ts">
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import Archive from '@lucide/svelte/icons/archive';
  import ChartNoAxesCombined from '@lucide/svelte/icons/chart-no-axes-combined';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Globe from '@lucide/svelte/icons/globe';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Menu from '@lucide/svelte/icons/menu';
  import Route from '@lucide/svelte/icons/route';
  import Settings from '@lucide/svelte/icons/settings';
  import Shield from '@lucide/svelte/icons/shield';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Upload from '@lucide/svelte/icons/upload';
  import X from '@lucide/svelte/icons/x';
  import { analyticsMessages } from '$lib/components/analytics/messages';
  import Brand from '$lib/components/Brand.svelte';
  import { messagesFor, uiMessages } from '$lib/i18n/locale';
  import { linkMessages } from '$lib/i18n/links';
  import { preferenceMessages } from '$lib/i18n/preferences';
  import type { LayoutProps } from './$types';
  import { backupMessages } from './backup/messages';
  import { adminBreadcrumbs } from './breadcrumbs';
  import { csvMessages } from './import/messages';
  import './admin-context.css';

  let { data, children }: LayoutProps = $props();
  let messages = $derived(messagesFor(data.locale));
  let copy = $derived(uiMessages(data.locale));
  let links = $derived(linkMessages(data.locale));
  let preferences = $derived(preferenceMessages(data.locale));
  let pathname = $derived(page.url.pathname.replace(/\/$/, ''));
  let workspace = $derived([
    {
      href: '/admin',
      label: messages['admin.overview'],
      icon: LayoutDashboard,
    },
    { href: '/admin/links', label: links.links, icon: Link2 },
    {
      href: '/admin/analytics',
      label: analyticsMessages(data.locale).title,
      icon: ChartNoAxesCombined,
    },
  ]);
  let groups = $derived([
    {
      label: copy.navigation.groups.tools,
      items: [
        ...(data.demoGuest
          ? []
          : [
              {
                href: '/admin/import',
                label: csvMessages(data.locale).title,
                icon: Upload,
              },
              { href: '/admin/utm', label: 'UTM', icon: Route },
            ]),
        {
          href: '/admin/guardian',
          label: copy.guardian.title,
          icon: ShieldCheck,
        },
      ],
    },
    {
      label: copy.navigation.groups.instance,
      items: [
        ...(data.demoGuest
          ? []
          : [{ href: '/admin/domains', label: links.domains, icon: Globe }]),
        ...(data.user.role === 'owner'
          ? [
              {
                href: '/admin/backup',
                label: backupMessages(data.locale).title,
                icon: Archive,
              },
              { href: '/admin/integrations/mcp', label: 'MCP', icon: Route },
            ]
          : []),
        {
          href: '/admin/settings/ai',
          label: copy.aiInsights.settings,
          icon: Sparkles,
        },
        {
          href: '/admin/settings',
          label: preferences.settings,
          icon: Settings,
        },
        ...(data.demoGuest || data.user.role === 'owner'
          ? [
              {
                href: '/admin/settings/security',
                label: messages['admin.security'],
                icon: Shield,
              },
            ]
          : []),
        ...(data.demoGuest
          ? []
          : [
              {
                href: '/admin/api-keys',
                label: messages['admin.apiKeys'],
                icon: KeyRound,
              },
            ]),
      ],
    },
  ]);
  let manageActive = $derived(
    groups.some((group) =>
      group.items.some(({ href }) => current(href, pathname)),
    ),
  );
  let breadcrumbs = $derived(
    page.route.id === '/admin' || page.route.id === '/admin/links'
      ? []
      : adminBreadcrumbs(
          page.route.id,
          page.url.pathname,
          data.locale,
          page.data.linkContext,
        ),
  );
  let drawer: HTMLDialogElement;
  let manageMenu: HTMLElement;
  let accountMenu = $state<HTMLElement>();

  afterNavigate(({ from, to }) => {
    if (!from || !to || from.url.pathname === to.url.pathname) return;
    drawer?.close();
    manageMenu?.hidePopover?.();
    accountMenu?.hidePopover?.();
  });

  function current(href: string, path: string) {
    if (href === path) return 'page';
    if (href === '/admin' || !path.startsWith(href + '/')) return undefined;
    if (
      href === '/admin/settings' &&
      ['/admin/settings/ai', '/admin/settings/security'].some(
        (section) => path === section || path.startsWith(section + '/'),
      )
    ) {
      return undefined;
    }
    return 'location';
  }
</script>

{#snippet entries(items: typeof workspace, onNavigate: () => void)}
  <ul class="nav-list">
    {#each items as item (item.href)}
      <li>
        <a
          class="nav-entry"
          href={item.href}
          aria-current={current(item.href, pathname)}
          onclick={onNavigate}
        >
          <item.icon size={17} strokeWidth={1.8} aria-hidden="true" />
          <span>{item.label}</span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet management(onNavigate: () => void)}
  {#each groups as group (group.label)}
    <p class="nav-group">{group.label}</p>
    {@render entries(group.items, onNavigate)}
  {/each}
{/snippet}

<div class="admin-shell">
  <header class="topbar">
    <div class="shell-inner topbar-inner">
      <div class="topbar-brand"><Brand href="/admin" /></div>
      <nav class="workspace-nav" aria-label={copy.navigation.groups.workspace}>
        {#each workspace as item (item.href)}
          <a
            class="workspace-tab"
            href={item.href}
            aria-current={current(item.href, pathname)}
          >
            {item.label}
          </a>
        {/each}
        <button
          class="workspace-tab manage-trigger"
          type="button"
          aria-current={manageActive ? 'location' : undefined}
          popovertarget="admin-manage"
        >
          {copy.navigation.manage}
          <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
        </button>
        <div
          class="shell-popover manage-menu"
          id="admin-manage"
          popover="auto"
          bind:this={manageMenu}
        >
          {@render management(() => manageMenu.hidePopover())}
        </div>
      </nav>
      <div class="topbar-actions">
        <button
          class="menu-button"
          type="button"
          aria-label={copy.navigation.open}
          aria-haspopup="dialog"
          aria-controls="admin-navigation"
          commandfor="admin-navigation"
          command="show-modal"
          onclick={(event) => {
            if (!('commandForElement' in event.currentTarget))
              drawer.showModal();
          }}
        >
          <Menu size={20} aria-hidden="true" />
        </button>
        {#if data.demoGuest}
          <div class="demo-account">
            <span>Demo</span>
            <a href="/login">{messages['login.submit']}</a>
          </div>
        {:else}
          <div class="account">
            <button
              class="account-trigger"
              type="button"
              aria-label={copy.navigation.account}
              popovertarget="admin-account"
            >
              <span class="account-mark" aria-hidden="true">
                {data.user.email.slice(0, 1).toUpperCase()}
              </span>
            </button>
            <div
              class="shell-popover account-menu"
              id="admin-account"
              popover="auto"
              bind:this={accountMenu}
            >
              <div class="account-identity">
                <span class="account-email">{data.user.email}</span>
                <span class="account-zone">
                  {preferences.effective}: {data.timeZone}
                </span>
              </div>
              <a
                class="account-link"
                href="/admin/settings#personal-preferences"
                onclick={() => accountMenu?.hidePopover()}
              >
                {copy.settingsGroups.personal}
              </a>
              <form method="POST" action="/logout">
                <input type="hidden" name="csrfToken" value={data.csrfToken} />
                <button type="submit" class="account-link">
                  {messages['admin.signOut']}
                </button>
              </form>
            </div>
          </div>
        {/if}
      </div>
    </div>
  </header>
  <dialog
    id="admin-navigation"
    class="drawer"
    bind:this={drawer}
    aria-label={copy.navigation.groups.workspace}
  >
    <div class="drawer-header">
      <Brand href="/admin" />
      <form method="dialog">
        <button
          class="drawer-close"
          type="submit"
          aria-label={copy.navigation.close}
        >
          <X size={22} aria-hidden="true" />
        </button>
      </form>
    </div>
    <nav>
      {@render entries(workspace, () => drawer.close())}
      {@render management(() => drawer.close())}
    </nav>
  </dialog>
  <div class="admin-content">
    {#if data.demoGuest}
      <div class="demo-notice">
        <p class="shell-inner">{copy.demo.sharedLinks}</p>
      </div>
    {/if}
    {#if breadcrumbs.length}
      <nav
        class="shell-inner breadcrumbs"
        aria-label={copy.navigation.breadcrumb}
      >
        <ol>
          {#each breadcrumbs as crumb, index (index)}
            <li>
              {#if index > 0}
                <span class="breadcrumb-separator" aria-hidden="true">/</span>
              {/if}
              {#if crumb.href && index < breadcrumbs.length - 1}
                <a href={crumb.href}>{crumb.label}</a>
              {:else}
                <span aria-current="page">{crumb.label}</span>
              {/if}
            </li>
          {/each}
        </ol>
      </nav>
    {/if}
    <main class="shell-inner main-content">{@render children()}</main>
  </div>
</div>

<style>
  .admin-shell {
    --shell-topbar-height: 64px;
    --shell-width: 1280px;
    --shell-gutter: clamp(16px, 3.28vw, 42px);
    --shell-edge: max(
      var(--shell-gutter),
      calc((100vw - var(--shell-width)) / 2 + var(--shell-gutter))
    );
    min-height: 100vh;
    background: var(--ui-background);
    color: var(--ui-text);
  }
  .shell-inner {
    width: 100%;
    max-width: var(--shell-width);
    margin-inline: auto;
    padding-inline: var(--shell-gutter);
  }
  .topbar {
    position: sticky;
    top: 0;
    z-index: 20;
    border-bottom: 1px solid var(--ui-border);
    background: var(--ui-background);
  }
  .topbar-inner {
    display: flex;
    align-items: stretch;
    gap: clamp(24px, 3.6vw, 52px);
    min-height: var(--shell-topbar-height);
  }
  .topbar-brand {
    display: flex;
    align-items: center;
    min-width: 0;
    max-width: 185px;
  }
  .topbar-brand :global(.brand-lockup) {
    gap: 9px;
    min-height: 44px;
    font-size: 0.9375rem;
    letter-spacing: -0.04em;
  }
  .topbar-brand :global(img) {
    width: 32px;
    height: 32px;
  }
  .topbar-brand :global(.brand-lockup > span) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .workspace-nav {
    display: flex;
    align-items: stretch;
    gap: clamp(12px, 1.66vw, 24px);
  }
  .workspace-tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding-inline: 4px;
    color: var(--ui-text-muted);
    font-size: 0.8125rem;
    font-weight: 550;
    text-decoration: none;
    white-space: nowrap;
  }
  .workspace-tab:hover,
  .workspace-tab[aria-current],
  .manage-trigger:has(+ :popover-open) {
    color: var(--ui-text);
  }
  .workspace-tab[aria-current] {
    font-weight: 700;
  }
  .workspace-tab[aria-current]::after {
    position: absolute;
    inset: auto 2px -1px;
    height: 2px;
    background: var(--ui-primary);
    content: '';
  }
  .manage-trigger,
  .account-trigger,
  .drawer-close,
  .menu-button {
    cursor: pointer;
  }
  .manage-trigger:has(+ :popover-open) :global(svg) {
    transform: rotate(180deg);
  }
  .topbar-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    margin-inline-start: auto;
  }
  .menu-button {
    display: none;
  }
  .account-trigger,
  .drawer-close {
    display: grid;
    min-width: 44px;
    min-height: 44px;
    place-items: center;
    border-radius: var(--ui-radius-sm);
    color: var(--ui-text);
  }
  .account-trigger {
    justify-items: end;
  }
  .account-mark {
    display: grid;
    width: 32px;
    height: 32px;
    place-items: center;
    border: 1px solid var(--ui-border);
    border-radius: 50%;
    background: var(--ui-surface);
    font-size: 0.8rem;
    font-weight: 700;
  }
  .account-trigger:hover .account-mark,
  .account:has(:popover-open) .account-mark {
    border-color: var(--ui-control-border);
  }
  .shell-popover {
    position: fixed;
    max-width: calc(100vw - var(--shell-gutter) * 2);
    max-height: calc(100dvh - var(--shell-topbar-height) - 12px);
    overflow: auto;
    margin: 0;
    padding: 6px;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-md);
    background: var(--ui-surface);
    color: var(--ui-text);
    box-shadow: var(--ui-shadow-raised);
  }
  .manage-menu {
    inset: calc(var(--shell-topbar-height) + 5px) auto auto
      calc(var(--shell-edge) + 380px);
    top: calc(anchor(bottom, var(--shell-topbar-height)) + 5px);
    left: anchor(left, calc(var(--shell-edge) + 380px));
    width: 232px;
  }
  .account-menu {
    inset: calc(var(--shell-topbar-height) + 5px) var(--shell-edge) auto auto;
    top: calc(anchor(bottom, var(--shell-topbar-height)) + 5px);
    right: anchor(right, var(--shell-edge));
    width: max-content;
    max-width: min(300px, calc(100vw - var(--shell-gutter) * 2));
    min-width: 200px;
  }
  .nav-list {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .nav-group {
    margin: 12px 10px 3px;
    color: var(--ui-text-muted);
    font-size: 0.75rem;
    font-weight: 650;
  }
  .nav-entry,
  .account-link {
    display: flex;
    width: 100%;
    min-height: 36px;
    align-items: center;
    gap: 9px;
    padding: 5px 10px;
    border-radius: var(--ui-radius-sm);
    color: var(--ui-text);
    font-size: 0.875rem;
    font-weight: 550;
    overflow-wrap: anywhere;
    text-align: start;
    text-decoration: none;
  }
  .nav-entry :global(svg) {
    flex: none;
    color: var(--ui-text-muted);
  }
  .nav-entry:hover,
  .account-link:hover {
    background: var(--ui-background);
  }
  .nav-entry[aria-current] {
    background: var(--ui-accent-surface);
    font-weight: 700;
  }
  .account-identity {
    display: grid;
    gap: 3px;
    margin-bottom: 4px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--ui-border);
    overflow-wrap: anywhere;
  }
  .account-email {
    font-size: 0.8125rem;
    font-weight: 650;
  }
  .account-zone {
    color: var(--ui-text-muted);
    font-size: 0.75rem;
  }
  .account-link {
    min-height: 44px;
  }
  .demo-account {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    color: var(--ui-text-muted);
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .demo-account a {
    display: flex;
    min-height: 44px;
    align-items: center;
    color: var(--ui-link);
    font-weight: 650;
  }
  .demo-notice {
    padding-block: 9px;
    border-bottom: 1px solid var(--ui-border);
    background: var(--ui-accent-surface);
    font-size: 0.8125rem;
  }
  .breadcrumbs {
    padding-block-start: 12px;
  }
  .breadcrumbs ol {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .breadcrumbs li {
    display: flex;
    max-width: 100%;
    min-width: 0;
    min-height: 32px;
    align-items: center;
    color: var(--ui-text-muted);
    font-size: 0.8125rem;
  }
  .breadcrumb-separator {
    flex: none;
    margin-inline: 8px;
  }
  .breadcrumbs a,
  .breadcrumbs [aria-current] {
    overflow-wrap: anywhere;
  }
  .breadcrumbs [aria-current] {
    color: var(--ui-text);
    font-weight: 650;
  }
  .breadcrumbs a {
    display: flex;
    min-height: inherit;
    align-items: center;
    color: inherit;
    text-decoration: none;
  }
  .breadcrumbs a:hover {
    color: var(--ui-link);
    text-decoration: underline;
  }
  .main-content {
    min-width: 0;
    padding-block: 34px 80px;
  }
  .breadcrumbs + .main-content {
    padding-block-start: 16px;
  }
  .drawer {
    position: fixed;
    inset: 0 auto 0 0;
    width: min(300px, 85vw);
    max-height: none;
    height: 100dvh;
    margin: 0;
    padding: 16px;
    border: 0;
    background: var(--ui-surface);
    color: var(--ui-text);
  }
  .drawer::backdrop {
    background: rgb(0 0 0 / 55%);
  }
  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    margin-bottom: 8px;
  }
  .drawer-header :global(.brand-lockup) {
    min-height: 44px;
  }
  .drawer-header :global(.brand-lockup > span) {
    overflow-wrap: anywhere;
  }
  .drawer .nav-entry {
    min-height: 44px;
  }
  .workspace-tab:focus-visible,
  .nav-entry:focus-visible,
  .drawer-close:focus-visible,
  .menu-button:focus-visible,
  .breadcrumbs a:focus-visible,
  .demo-account a:focus-visible,
  .account-trigger:focus-visible,
  .account-link:focus-visible {
    outline: 2px solid var(--ui-focus);
    outline-offset: 2px;
  }
  .workspace-tab:focus-visible {
    outline-offset: -2px;
  }
  @media (max-width: 767px) {
    .admin-shell {
      --shell-topbar-height: 55px;
    }
    .topbar-inner {
      gap: 8px;
    }
    .topbar-brand {
      max-width: none;
    }
    .workspace-nav {
      display: none;
    }
    .menu-button {
      display: grid;
      width: 44px;
      height: 44px;
      place-items: center;
      border-radius: var(--ui-radius-sm);
      color: var(--ui-text-muted);
    }
    .demo-account {
      gap: 6px;
    }
    .demo-account span {
      display: none;
    }
    .breadcrumbs li {
      min-height: 44px;
    }
    .main-content {
      padding-block: 21px 60px;
    }
  }
</style>
