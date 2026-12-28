// Vault settings panel controls: bio quote, 4 Spotify modes, live details, 2-step resets, logout.

import defaultLinks from '../../../data/links.json';
import { normalizeLinks } from '../../lib/config';
import type { ConfiguredLink, SpotifyMode, VaultLiveFeatures } from '../../lib/types';
import { allFeaturesTrue, FEATURE_SWITCHES, serializeVaultLinks } from './index';
import { logoutVault } from './pin-modal';

export interface VaultSettingsDeps {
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
  rebuildRows: () => void;
  close: () => void;
  onStartReorder: () => void;
  onExitReorder: () => Promise<void>;
  resetVisitors: () => Promise<'ok' | 'unauthorized' | 'error'>;
  saveUpdate: (payload: Record<string, unknown>, apply: () => void, okMsg: string) => Promise<void>;
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

function wireConfirm(id: string, idleText: string, confirmText: string, action: () => Promise<void>): void {
  const btn = byId<HTMLButtonElement>(id);
  if (!btn) return;
  let resetTimer: number | undefined;
  btn.addEventListener('click', () => {
    if (!btn.hasAttribute('data-confirm')) {
      btn.dataset.confirm = '';
      btn.textContent = confirmText;
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        delete btn.dataset.confirm;
        btn.textContent = idleText;
      }, 4000);
      return;
    }
    window.clearTimeout(resetTimer);
    delete btn.dataset.confirm;
    btn.textContent = idleText;
    void action();
  });
}

export function bindVaultSettings(deps: VaultSettingsDeps) {
  const bioInput = byId<HTMLTextAreaElement>('vaultBioInput');
  const bioCount = byId<HTMLElement>('bioCount');
  const visitorEl = byId<HTMLElement>('vaultVisitorCount');

  const syncBioCount = () => {
    if (bioCount && bioInput) bioCount.textContent = `${bioInput.value.length} / 90`;
  };

  const syncControls = (syncBio = true) => {
    if (bioInput && syncBio) {
      bioInput.value = deps.getBioQuote();
      syncBioCount();
    }
    const mode = deps.getSpotifyMode();
    for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="spotifyMode"]')) {
      radio.checked = radio.value === mode;
    }
    const features = deps.getLiveFeatures();
    for (const [key, id] of FEATURE_SWITCHES) {
      const input = byId<HTMLInputElement>(id);
      if (input) input.checked = features[key];
    }
  };

  bioInput?.addEventListener('input', syncBioCount);
  byId('saveBioBtn')?.addEventListener('click', () => {
    const next = (bioInput?.value || '').trim().slice(0, 90);
    void deps.saveUpdate({ bioQuote: next }, () => {
      deps.setBioQuote(next);
      syncControls();
      deps.rerender();
    }, 'Bio quote saved');
  });

  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="spotifyMode"]')) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const next = radio.value as SpotifyMode;
      void deps.saveUpdate({ spotifyMode: next }, () => {
        deps.setSpotifyMode(next);
        deps.rerender();
      }, `Spotify mode: ${next}`);
    });
  }

  for (const [key, id] of FEATURE_SWITCHES) {
    const sw = byId<HTMLInputElement>(id);
    sw?.addEventListener('change', () => {
      const next = { ...deps.getLiveFeatures(), [key]: sw.checked };
      void deps.saveUpdate({ liveFeatures: next }, () => {
        deps.setLiveFeatures(next);
        deps.rerender();
      }, 'Live detail setting saved');
    });
  }

  byId('liveReorderBtn')?.addEventListener('click', () => {
    deps.close();
    deps.onStartReorder();
  });

  wireConfirm('resetVisitorsBtn', 'Reset visitors', 'Press again to reset', async () => {
    const res = await deps.resetVisitors();
    if (res === 'unauthorized') { deps.close(); deps.showToast('Session expired. Unlock Vault again.'); }
    else if (res === 'ok') { if (visitorEl) visitorEl.textContent = '0'; deps.showToast('Visitor counter reset'); }
    else deps.showToast('Could not reset visitors');
  });

  wireConfirm('resetDefaultsBtn', 'Restore defaults', 'Press again to restore', async () => {
    const freshLinks = normalizeLinks(defaultLinks as ConfiguredLink[]);
    const freshFeat = allFeaturesTrue();
    await deps.saveUpdate(
      { links: serializeVaultLinks(freshLinks), bioQuote: '', spotifyMode: 'auto', liveFeatures: freshFeat },
      () => {
        deps.setLinks(freshLinks);
        deps.setBioQuote('');
        deps.setSpotifyMode('auto');
        deps.setLiveFeatures(freshFeat);
        syncControls();
        deps.rerender();
        deps.rebuildRows();
      },
      'Defaults restored',
    );
  });

  const logout = byId<HTMLButtonElement>('vaultLogoutBtn');
  logout?.addEventListener('click', async () => {
    logout.disabled = true;
    const loggedOut = await logoutVault();
    logout.disabled = false;
    if (!loggedOut) {
      logout.focus();
      deps.showToast('Could not log out of Vault. Try again.');
      return;
    }
    await deps.onExitReorder();
    if (visitorEl) visitorEl.textContent = '--';
    deps.close();
    deps.showToast('Logged out of Vault');
  });

  return { syncControls };
}
