import { sanitizeUrl, showToast } from '../../lib/dom';

const ownerKey = 'ta13_vault_owner_device';
let visitPending = false;

function rememberOwner(): void {
  try {
    localStorage.setItem(ownerKey, '1');
  } catch {
    // Visitor tracking is optional when storage is unavailable.
  }
}

function onVaultPinClose(event: Event): void {
  const dialog = event.currentTarget as HTMLDialogElement;
  if (dialog.returnValue === 'ok') rememberOwner();
}

export function initShare(): void {
  const button = document.getElementById('shareBtn');
  button?.addEventListener('click', async () => {
    const url = sanitizeUrl(document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href);
    if (!url) return;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link copied');
    } catch {
      showToast('Could not copy the link');
    }
  });
}

export function trackVisit(): void {
  try {
    // The Vault PIN dialog closes with "ok" after a successful login.
    document.getElementById('pinDialog')?.addEventListener('close', onVaultPinClose);
    if (localStorage.getItem('ta13_is_admin') === 'true') {
      rememberOwner();
      return;
    }
    if (visitPending || localStorage.getItem(ownerKey) || localStorage.getItem('ta13_visit_recorded')) return;
    let deviceId = localStorage.getItem('ta13_device_id');
    if (!deviceId || !/^[\w-]{8,64}$/.test(deviceId)) {
      deviceId = crypto.randomUUID();
      localStorage.setItem('ta13_device_id', deviceId);
    }

    const request = fetch('/api/track-visit', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId }),
      keepalive: true,
    });
    visitPending = true;
    void request
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (data?.ok !== true) return;
        if (data.skipped === 'owner') rememberOwner();
        else if (data.skipped === undefined) localStorage.setItem('ta13_visit_recorded', '1');
      })
      .catch(() => {})
      .finally(() => { visitPending = false; });
  } catch {
    // Tracking is optional when storage is unavailable.
  }
}
