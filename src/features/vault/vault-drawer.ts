// Accessible Vault drawer: inert + hidden when closed, LTR/RTL, focus trap, and serialized saves.

import type { ConfiguredLink, SpotifyMode, VaultLiveFeatures } from '../../lib/types';
import { serializeVaultLinks, type VaultWriteResult } from './index';
import { openPinModal } from './pin-modal';
import { renderVaultRows } from './vault-rows';
import { bindVaultSettings } from './vault-settings';

export interface VaultDrawerDeps {
  getLinks: () => ConfiguredLink[];
  setLinks: (links: ConfiguredLink[]) => void;
  getBioQuote: () => string;
  setBioQuote: (q: string) => void;
  getSpotifyMode: () => SpotifyMode;
  setSpotifyMode: (mode: SpotifyMode) => void;
  getLiveFeatures: () => VaultLiveFeatures;
  setLiveFeatures: (features: VaultLiveFeatures) => void;
  showToast: (msg: string) => void;
  rerender: () => void;
  onStartReorder: () => void;
  onExitReorder: () => Promise<void>;
  postVault: (payload: Record<string, unknown>) => Promise<VaultWriteResult>;
  fetchVisitors: () => Promise<number | 'unauthorized' | 'error'>;
  resetVisitors: () => Promise<'ok' | 'unauthorized' | 'error'>;
}

export interface VaultDrawerController {
  open: (trigger?: HTMLElement | null) => Promise<void>;
  close: () => void;
  isOpen: () => boolean;
  commitLinks: (links: ConfiguredLink[]) => Promise<string | null>;
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

export function createVaultDrawer(deps: VaultDrawerDeps): VaultDrawerController {
  const drawer = byId<HTMLElement>('adminVault');
  const closeBtn = byId<HTMLButtonElement>('vaultCloseBtn');
  const visitorEl = byId<HTMLElement>('vaultVisitorCount');
  const listEl = byId<HTMLElement>('vaultControls');

  let openState = false;
  let lastTrigger: HTMLElement | null = null;
  let openAc: AbortController | null = null;
  let rowsAc: AbortController | null = null;
  let hideTimer: number | undefined;
  let stopHideListener: (() => void) | undefined;
  let writes = Promise.resolve();

  const serialize = <T>(write: () => Promise<T>): Promise<T> => {
    const result = writes.then(write);
    writes = result.then(() => {}, () => {});
    return result;
  };

  const setBackgroundInert = (value: boolean) => {
    const lintel = document.querySelector<HTMLElement>('.lintel');
    const wall = byId<HTMLElement>('wall');
    if (lintel) lintel.inert = value;
    if (wall) wall.inert = value;
  };

  const showSaved = (status: VaultWriteResult, message: string) => {
    deps.showToast(status === 'mirror-failed' ? `${message}. GitHub mirror failed.` : message);
  };

  const saveUpdate = (payload: Record<string, unknown>, apply: () => void, okMsg: string) => {
    const focus = document.activeElement as HTMLElement | null;
    if (drawer) drawer.inert = true;
    return serialize(async () => {
      const status = await deps.postVault(payload);
      if (drawer && openState) {
        drawer.inert = false;
        if (focus?.isConnected && drawer.contains(focus)) focus.focus({ preventScroll: true });
      }
      if (status === 'unauthorized') {
        close();
        deps.showToast('Session expired. Unlock Vault again.');
      } else if (status === 'error') {
        settings.syncControls(false);
        rebuildRows();
        deps.showToast('Save failed. Try again.');
      } else {
        apply();
        showSaved(status, okMsg);
      }
    });
  };

  const rebuildRows = () => {
    if (!listEl) return;
    if (!rowsAc || rowsAc.signal.aborted) {
      listEl.replaceChildren();
      rowsAc = new AbortController();
    }
    renderVaultRows(listEl, {
      getLinks: deps.getLinks,
      commitLinks: (next, _prev, msg) => {
        void saveUpdate({ links: serializeVaultLinks(next) }, () => {
          deps.setLinks(next);
          deps.rerender();
          rebuildRows();
        }, msg);
      },
    }, rowsAc.signal);
  };

  const close = () => {
    if (!drawer || !openState || drawer.inert) return;
    openState = false;
    openAc?.abort();
    openAc = null;
    rowsAc?.abort();
    rowsAc = null;
    setBackgroundInert(false);
    if (lastTrigger?.isConnected) lastTrigger.focus();
    else if (drawer.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();

    drawer.classList.remove('vault-open');
    drawer.inert = true;
    window.clearTimeout(hideTimer);
    const finishHide = () => {
      window.clearTimeout(hideTimer);
      stopHideListener?.();
      if (!openState) drawer.hidden = true;
    };
    const onTransitionEnd = (event: Event) => {
      if (event.target === drawer) finishHide();
    };
    drawer.addEventListener('transitionend', onTransitionEnd);
    stopHideListener = () => drawer.removeEventListener('transitionend', onTransitionEnd);
    hideTimer = window.setTimeout(finishHide, 300);
  };

  const settings = bindVaultSettings({ ...deps, rebuildRows, close, saveUpdate });
  closeBtn?.addEventListener('click', close);

  const open = async (trigger?: HTMLElement | null) => {
    if (!drawer) return;
    window.clearTimeout(hideTimer);
    stopHideListener?.();
    lastTrigger = trigger ?? (document.activeElement as HTMLElement | null);
    settings.syncControls();
    rebuildRows();
    drawer.hidden = false;
    drawer.inert = false;
    void drawer.offsetWidth;
    drawer.classList.add('vault-open');
    setBackgroundInert(true);
    openState = true;

    openAc?.abort();
    openAc = new AbortController();
    const { signal } = openAc;
    document.addEventListener('keydown', (e) => {
      if (!openState) return;
      if (e.key === 'Escape' && !document.documentElement.hasAttribute('data-dragging')) {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== 'Tab') return;
      const nodes = Array.from(drawer.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
      if (!nodes.length) return;
      if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes[nodes.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === nodes[nodes.length - 1]) { e.preventDefault(); nodes[0].focus(); }
    }, { signal });

    document.addEventListener('pointerdown', (e) => {
      if (openState && e.target === document.body) close();
    }, { signal });

    closeBtn?.focus();
    if (!visitorEl) return;
    visitorEl.textContent = '...';
    const count = await deps.fetchVisitors();
    if (count === 'unauthorized') { visitorEl.textContent = '--'; close(); }
    else visitorEl.textContent = typeof count === 'number' ? count.toLocaleString() : '--';
  };

  return {
    open,
    close,
    isOpen: () => openState,
    commitLinks: (links) => serialize(async () => {
      const payload = { links: serializeVaultLinks(links) };
      let status = await deps.postVault(payload);
      if (status === 'unauthorized' && await openPinModal(byId('hudDoneBtn'))) {
        status = await deps.postVault(payload);
      }
      if (status === 'unauthorized') return 'Session expired. Select Save to unlock Vault.';
      if (status === 'error') return 'Save failed. Select Save to try again.';
      showSaved(status, 'Changes saved');
      return null;
    }),
  };
}
