<script lang="ts">
  import { onMount } from 'svelte';
  import { screenshotMessages } from '$lib/i18n/screenshots';
  import type { Locale } from '$lib/i18n/locale';
  import { brand } from '$lib/brand';

  type ScreenshotView = {
    status: string;
    eligibility: string | null;
    errorCode: string | null;
    targetHost: string | null;
    canGenerate: boolean;
    canDelete: boolean;
    hasImage: boolean;
    version: string | null;
    capturedAt: number | null;
    width: number | null;
    height: number | null;
    nextRetryAt: number | null;
  };
  let {
    id,
    csrfToken,
    locale,
    timeZone,
    initial,
  }: {
    id: string;
    csrfToken: string;
    locale: Locale;
    timeZone: string;
    initial: ScreenshotView | null;
  } = $props();
  let localView = $state<ScreenshotView | null | undefined>(undefined);
  let view = $derived(localView === undefined ? initial : localView);
  let working = $state(false);
  let message = $state('');
  let imageFailed = $state(false);
  let dialog = $state<HTMLDialogElement>();
  let enlarged = $state(false);
  let pollExpired = $state(false);
  let startPolling = () => {};
  let m = $derived(screenshotMessages(locale));
  let endpoint = $derived(`/admin/links/${encodeURIComponent(id)}/screenshot`);
  let imageUrl = $derived(
    view?.version
      ? `${endpoint}/image?v=${encodeURIComponent(view.version)}`
      : '',
  );
  let captured = $derived(
    view?.capturedAt
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone,
        }).format(new Date(view.capturedAt * 1000))
      : '',
  );
  let busy = $derived(view?.status === 'queued' || view?.status === 'running');
  let captureError = $derived(
    view?.errorCode ? (m[view.errorCode as keyof typeof m] ?? m.failed) : '',
  );
  let retryAt = $derived(
    view?.nextRetryAt
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone,
        }).format(new Date(view.nextRetryAt * 1000))
      : '',
  );

  async function refresh(signal?: AbortSignal) {
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
        signal,
      });
      if (response.ok) {
        localView = (await response.json()) as ScreenshotView;
        imageFailed = false;
      } else if (response.status === 404) {
        localView = null;
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        message = m.unavailable;
    }
  }

  async function submit(method: 'POST' | 'DELETE') {
    if (working) return;
    working = true;
    message = '';
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ csrfToken }),
      });
      if (response.ok) {
        await refresh();
        if (method === 'POST' && busy) startPolling();
      } else {
        let code = 'requestFailed';
        try {
          const body = (await response.json()) as { error?: string };
          if (body.error && Object.hasOwn(m, body.error)) code = body.error;
        } catch {
          /* Keep the fixed fallback message. */
        }
        message = m[code as keyof typeof m] ?? m.requestFailed;
        await refresh();
      }
    } catch {
      message = m.requestFailed;
    } finally {
      working = false;
    }
  }

  onMount(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let deadline = 0;
    let count = 0;
    const delays = [2_000, 5_000, 10_000];

    function clearTimer() {
      if (timer) clearTimeout(timer);
      timer = undefined;
    }

    function schedule() {
      clearTimer();
      if (stopped || document.hidden || !busy) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        pollExpired = true;
        return;
      }
      timer = setTimeout(
        tick,
        Math.min(remaining, delays[Math.min(count, delays.length - 1)]),
      );
    }

    async function tick() {
      if (stopped || document.hidden) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        pollExpired = busy;
        return;
      }
      count++;
      const request = new AbortController();
      controller = request;
      const abort = setTimeout(() => request.abort(), remaining);
      await refresh(request.signal);
      clearTimeout(abort);
      if (controller === request) controller = undefined;
      schedule();
    }

    function beginPolling() {
      clearTimer();
      controller?.abort();
      deadline = Date.now() + 120_000;
      pollExpired = false;
      count = 0;
      schedule();
    }

    function visibility() {
      if (document.hidden) {
        clearTimer();
        controller?.abort();
      } else {
        schedule();
      }
    }

    startPolling = beginPolling;
    document.addEventListener('visibilitychange', visibility);
    if (busy) beginPolling();
    return () => {
      stopped = true;
      clearTimer();
      controller?.abort();
      document.removeEventListener('visibilitychange', visibility);
      startPolling = () => {};
    };
  });
</script>

<section
  class="screenshot-section"
  aria-labelledby="destination-screenshot-heading"
>
  <div class="section-heading">
    <div>
      <h2 id="destination-screenshot-heading">{m.title}</h2>
      <p>{m.defaultPreview}{view?.targetHost ? ` · ${view.targetHost}` : ''}</p>
    </div>
    <div class="actions">
      {#if view?.canGenerate && view.status !== 'queued' && view.status !== 'running'}
        <button
          type="button"
          class="admin-button admin-button-primary"
          disabled={working}
          onclick={() => submit('POST')}
        >
          {view.hasImage ? m.retake : m.generate}
        </button>
      {/if}
      {#if view?.canDelete}
        <button
          type="button"
          class="admin-button admin-button-danger"
          disabled={working}
          onclick={() => {
            if (confirm(m.confirmDelete)) submit('DELETE');
          }}
        >
          {m.remove}
        </button>
      {/if}
    </div>
  </div>

  {#if view?.hasImage && imageUrl && !imageFailed}
    <button
      class="preview-button"
      type="button"
      aria-label={m.enlarge}
      onclick={() => {
        if (!dialog) return;
        enlarged = true;
        dialog.showModal();
      }}
    >
      <img
        src={imageUrl}
        alt={`${m.title} · ${view.targetHost ?? brand.name}`}
        loading="lazy"
        width="1280"
        height="720"
        onerror={() => (imageFailed = true)}
      />
    </button>
    {#if view.status === 'failed' || busy}
      <p class="previous-image">{m.previousImage}</p>
    {/if}
    {#if captureError}<p role="status" class="request-error">
        {captureError}{retryAt ? ` · ${m.retryAt} ${retryAt}` : ''}
      </p>{/if}
    {#if captured}<p class="capture-meta">
        {m.captured}
        {captured} · {view.width ?? 1280} × {view.height ?? 720}{busy
          ? ` · ${m.updated}`
          : ''}
      </p>{/if}
    <dialog
      bind:this={dialog}
      aria-label={m.enlarge}
      onclose={() => (enlarged = false)}
      onclick={(event) => {
        if (event.target === dialog) dialog?.close();
      }}
      onkeydown={(event) => {
        if (event.key === 'Escape') dialog?.close();
      }}
    >
      <button
        class="dialog-close admin-button"
        type="button"
        onclick={() => dialog?.close()}
      >
        {m.close}
      </button>
      {#if enlarged}
        <img
          src={imageUrl}
          alt={`${m.title} · ${view.targetHost ?? brand.name}`}
          loading="lazy"
          width="1280"
          height="720"
        />
      {/if}
    </dialog>
  {:else if busy}
    <p role="status" class="status-message">
      {view?.status === 'queued' ? m.queued : m.working}
    </p>
  {:else if view?.canGenerate}
    <p class="empty-message">
      {view?.errorCode
        ? (m[view.errorCode as keyof typeof m] ?? m.failed)
        : m.notConfigured}
    </p>
  {:else if view}
    <p role="status" class="empty-message">
      {view.errorCode
        ? (m[view.errorCode as keyof typeof m] ?? m.failed)
        : m.failed}
    </p>
  {:else}
    <p class="empty-message">{m.unavailable}</p>
  {/if}
  {#if view?.errorCode === 'security_verification_required'}
    <p class="security-gate">{m.securityGate}</p>
  {/if}
  {#if pollExpired && busy}<p class="status-message" role="status">
      {m.pollingEnded}
    </p>{/if}
  <p class="static-note">{m.staticNotice}</p>
  {#if message}<p role="alert" class="request-error">{message}</p>{/if}
</section>

<style>
  .screenshot-section {
    display: grid;
    gap: 0.75rem;
    padding-block: 1rem;
    border-block: 1px solid var(--ui-border);
  }
  .section-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
  h2 {
    font-weight: 650;
  }
  .section-heading p,
  .capture-meta,
  .static-note,
  .empty-message,
  .status-message,
  .security-gate {
    color: var(--ui-text-muted);
    font-size: 0.8rem;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .preview-button {
    display: block;
    width: min(100%, 40rem);
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    background: var(--ui-surface-muted);
    cursor: zoom-in;
  }
  .preview-button img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  dialog {
    width: min(96vw, 80rem);
    max-width: none;
    max-height: 94vh;
    padding: 2.75rem 0.75rem 0.75rem;
    margin: auto;
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-md);
    color: var(--ui-text);
    background: var(--ui-surface);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 70%);
  }
  dialog img {
    display: block;
    max-width: 100%;
    max-height: calc(94vh - 3.5rem);
    margin-inline: auto;
    object-fit: contain;
  }
  .dialog-close {
    position: absolute;
    inset: 0.5rem 0.5rem auto auto;
  }
  .request-error {
    color: var(--ui-negative);
    font-size: 0.875rem;
  }
  .security-gate {
    padding: 0.75rem;
    border-inline-start: 3px solid var(--ui-negative);
    background: var(--ui-negative-surface);
  }
  @media (max-width: 520px) {
    .section-heading {
      align-items: flex-start;
      flex-direction: column;
    }
    .actions,
    .actions button {
      width: 100%;
    }
  }
</style>
