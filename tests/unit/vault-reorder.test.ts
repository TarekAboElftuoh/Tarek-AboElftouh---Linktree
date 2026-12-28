import { expect, it, vi } from 'vitest';
import type { ConfiguredLink } from '../../src/lib/types';
import { allFeaturesTrue } from '../../src/features/vault/index';
import * as pinModal from '../../src/features/vault/pin-modal';
import { createReorderController } from '../../src/features/vault/reorder';
import { createVaultDrawer, type VaultDrawerDeps } from '../../src/features/vault/vault-drawer';

const link: ConfiguredLink = {
  id: 'a', title: 'Example', subtitle: '', url: 'https://example.com', visible: true, group: 'message', order: 0,
};

function setupHud() {
  const focusTrail: string[] = [];
  const hud = { hidden: true, inert: true, dataset: {} };
  const save = { disabled: false, textContent: 'Save', focus: () => focusTrail.push('save') };
  const note = { textContent: '' };
  const cancel = { disabled: false };
  const nodes = new Map<string, unknown>([
    ['gridReorderHUD', hud], ['hudDoneBtn', save], ['hudCancelBtn', cancel], ['benchNote', note],
    ['statusTrigger', { focus: () => focusTrail.push('trigger') }],
  ]);
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    getElementById: (id: string) => nodes.get(id) ?? null,
    querySelectorAll: () => [],
  });
  return { hud, save, note, cancel, focusTrail };
}

it('holds the draft while saving, shows a failure, and closes only after retry succeeds', async () => {
  const { hud, save, note, cancel, focusTrail } = setupHud();
  let links = [link];
  const sent: ConfiguredLink[][] = [];
  const pending = Promise.withResolvers<string | null>();
  const controller = createReorderController({
    getLinks: () => links,
    setLinks: (next) => { links = next; },
    rerender: () => {},
    onCommit: async (next) => {
      sent.push(next);
      return sent.length === 1 ? pending.promise : null;
    },
  });
  controller.enter();
  links = [{ ...link, visible: false }];
  const saving = controller.exit(true);
  expect(controller.isActive()).toBe(true);
  expect(save).toMatchObject({ textContent: 'Saving…', disabled: true });
  expect(cancel.disabled).toBe(true);
  await controller.exit(false);
  await controller.exit(true);
  expect(sent).toEqual([links]);

  pending.resolve('Save failed. Select Save to try again.');
  await saving;
  expect(controller.isActive()).toBe(true);
  expect(hud.dataset).toEqual({ state: 'error' });
  expect(note.textContent).toContain('Save failed');
  expect(save).toMatchObject({ textContent: 'Save', disabled: false });
  expect(focusTrail.at(-1)).toBe('save');
  expect(links[0].visible).toBe(false);

  await controller.exit(true);
  expect(sent).toEqual([links, links]);
  expect(controller.isActive()).toBe(false);
  expect(hud.hidden).toBe(true);
  expect(focusTrail.at(-1)).toBe('trigger');
});

it('closes an unchanged arrangement without posting', async () => {
  setupHud();
  let saves = 0;
  const controller = createReorderController({
    getLinks: () => [{ ...link, order: 10 }],
    setLinks: () => {},
    rerender: () => {},
    onCommit: async () => { saves += 1; return null; },
  });
  controller.enter();
  await controller.exit(true);
  expect(controller.isActive()).toBe(false);
  expect(saves).toBe(0);
});

it.each([true, false])('retries a 401 only when PIN authentication returns %s', async (authenticated) => {
  const { save } = setupHud();
  const auth = vi.spyOn(pinModal, 'openPinModal').mockResolvedValue(authenticated);
  const sent: Record<string, unknown>[] = [];
  const postVault: VaultDrawerDeps['postVault'] = async (payload) => {
    sent.push(payload);
    return sent.length === 1 ? 'unauthorized' : 'ok';
  };
  const drawer = createVaultDrawer({
    getLinks: () => [link], setLinks: () => {},
    getBioQuote: () => '', setBioQuote: () => {},
    getSpotifyMode: () => 'auto', setSpotifyMode: () => {},
    getLiveFeatures: allFeaturesTrue, setLiveFeatures: () => {},
    showToast: () => {}, rerender: () => {},
    onStartReorder: () => {}, onExitReorder: async () => {}, postVault,
    fetchVisitors: async () => 0, resetVisitors: async () => 'ok',
  });
  const result = await drawer.commitLinks([link]);
  expect(auth).toHaveBeenCalledWith(save);
  expect(sent).toHaveLength(authenticated ? 2 : 1);
  if (authenticated) {
    expect(sent[1]).toBe(sent[0]);
    expect(result).toBeNull();
  } else {
    expect(result).toContain('Session expired');
  }
});
