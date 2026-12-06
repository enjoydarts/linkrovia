<script lang="ts">
  import { page } from '$app/state';
  import { brand } from '$lib/brand';
  import AuthFrame from '$lib/components/auth/AuthFrame.svelte';
  import { protectionMessages } from '$lib/i18n/protection';
  import { messagesFor, resolveLocale } from '$lib/i18n/locale';
  import { landingCopy } from '$lib/i18n/landing';

  let locale = $derived(resolveLocale(page.data.locale, null));
  let text = $derived(
    page.status === 404 || page.status === 410
      ? protectionMessages(locale).unavailable
      : messagesFor(locale)['error.generic'],
  );
</script>

<svelte:head><title>{page.status} · {brand.name}</title></svelte:head>

<AuthFrame title={String(page.status)} description={text}>
  <a href="/" class="auth-action">{landingCopy[locale].home}</a>
</AuthFrame>
