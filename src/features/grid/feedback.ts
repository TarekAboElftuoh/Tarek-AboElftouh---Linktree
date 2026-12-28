// In-place copy and share feedback + live status announcements.

import { sanitizeUrl, showToast } from '../../lib/dom';

const confirmTimers = new WeakMap<HTMLElement, number>();

export function announce(message: string): void {
  const said = document.getElementById('said');
  if (said) said.textContent = message;
}

export function confirmInPlace(owner: HTMLElement | null, message: string): void {
  if (!owner) return;
  owner.dataset.copied = '';
  announce(message);
  const existing = confirmTimers.get(owner);
  if (existing !== undefined) window.clearTimeout(existing);
  confirmTimers.set(owner, window.setTimeout(() => {
    delete owner.dataset.copied;
    announce('');
  }, 1800));
}

function copyFallback(value: string): boolean {
  const field = document.createElement('textarea');
  const previous = document.activeElement as HTMLElement | null;
  field.value = value;
  field.readOnly = true;
  field.className = 'sr-only';
  document.body.append(field);
  field.select();
  const ok = document.execCommand('copy');
  field.remove();
  previous?.focus({ preventScroll: true });
  return ok;
}

export async function copyText(value: string): Promise<boolean> {
  try {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (!copyFallback(value)) throw new Error('Copy refused');
    }
    return true;
  } catch {
    showToast(`Could not copy: ${value}`);
    return false;
  }
}

export function initShareButton(): void {
  const button = document.getElementById('shareBtn');
  if (!button) return;
  button.addEventListener('click', async () => {
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
    const url = sanitizeUrl(canonical) ?? 'https://ta13.online/';
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // A second tap while the share sheet is still open: the sheet is the answer.
        if (error instanceof DOMException && error.name === 'InvalidStateError') return;
      }
    }
    if (await copyText(url)) {
      confirmInPlace(button, 'Link copied');
    }
  });
}
