import { expect, it, vi } from 'vitest';
import { allFeaturesTrue } from '../../src/features/vault/index';
import { bindVaultSettings } from '../../src/features/vault/vault-settings';

it.each([503, 'network', 204])('reports Vault logout outcome for %s', async (outcome) => {
  const logout = Object.assign(new EventTarget(), { disabled: false, focus: vi.fn() });
  const visitor = { textContent: '12' };
  vi.stubGlobal('document', {
    getElementById: (id: string) => ({ vaultLogoutBtn: logout, vaultVisitorCount: visitor })[id],
    querySelectorAll: () => [],
  });
  const fetch = vi.fn(async () => {
    if (outcome === 'network') throw new Error('offline');
    return new Response(null, { status: outcome });
  });
  vi.stubGlobal('fetch', fetch);
  const close = vi.fn();
  const showToast = vi.fn();
  const onExitReorder = vi.fn(async () => {});
  bindVaultSettings({
    getLinks: () => [], setLinks: vi.fn(), getBioQuote: () => '', setBioQuote: vi.fn(),
    getSpotifyMode: () => 'auto', setSpotifyMode: vi.fn(),
    getLiveFeatures: allFeaturesTrue, setLiveFeatures: vi.fn(),
    showToast, close, onExitReorder, rerender: vi.fn(), rebuildRows: vi.fn(),
    onStartReorder: vi.fn(), resetVisitors: async () => 'ok', saveUpdate: async () => {},
  });

  logout.dispatchEvent(new Event('click'));
  await vi.waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/vault-login', expect.objectContaining({ method: 'DELETE' }));
  expect(logout.disabled).toBe(false);
  if (outcome === 204) {
    expect(close).toHaveBeenCalledTimes(1);
    expect(onExitReorder).toHaveBeenCalledTimes(1);
    expect(visitor.textContent).toBe('--');
    expect(showToast).toHaveBeenCalledWith('Logged out of Vault');
  } else {
    expect(close).not.toHaveBeenCalled();
    expect(onExitReorder).not.toHaveBeenCalled();
    expect(visitor.textContent).toBe('12');
    expect(showToast).toHaveBeenCalledWith('Could not log out of Vault. Try again.');
  }
});
