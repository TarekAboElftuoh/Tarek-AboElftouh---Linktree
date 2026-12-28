import { expect, it, vi } from 'vitest';
import type { ConfiguredLink } from '../../src/lib/types';
import { allFeaturesTrue, postVault } from '../../src/features/vault/index';
import * as pinModal from '../../src/features/vault/pin-modal';
import { createReorderController } from '../../src/features/vault/reorder';
import { createVaultDrawer, type VaultDrawerDeps } from '../../src/features/vault/vault-drawer';
import * as roomControls from '../../src/features/vault/reorder-controls';

vi.mock('../../src/features/grid/slots', () => ({ settle: vi.fn() }));

const link: ConfiguredLink = {
  id: 'a', title: 'Example', subtitle: '', url: 'https://example.com', visible: true, group: 'message', order: 0,
};

function setupHud(withRoom = false) {
  const focusTrail: string[] = [];
  const hud = { hidden: true, inert: true, dataset: {} };
  const save = Object.assign(new EventTarget(), {
    disabled: false, textContent: 'Save', focus: () => focusTrail.push('save'),
  });
  const note = { textContent: '' };
  const cancel = Object.assign(new EventTarget(), { disabled: false });
  const nodes = new Map<string, unknown>([
    ['gridReorderHUD', hud], ['hudDoneBtn', save], ['hudCancelBtn', cancel], ['benchNote', note],
    ['statusTrigger', { focus: () => focusTrail.push('trigger') }],
  ]);
  const rooms = { querySelectorAll: () => [{ dataset: { id: link.id } }], append: () => {} };
  const wall = {
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector === '.rooms[data-group]' ? [rooms] : [],
  };
  if (withRoom) nodes.set('wall', wall);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: { dataset: {} },
    getElementById: (id: string) => nodes.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({}),
  }));
  return { hud, save, note, cancel, focusTrail };
}

it('holds the draft while saving, shows a failure, and closes only after retry succeeds', async () => {
  const { hud, save, note, cancel, focusTrail } = setupHud(true);
  const controls = vi.spyOn(roomControls, 'addRoomControls').mockImplementation(() => {});
  let links = [link];
  const cacheWrite = vi.fn((next: ConfiguredLink[]) => { links = next; });
  const render = vi.fn();
  const sent: ConfiguredLink[][] = [];
  const pending = Promise.withResolvers<string | null>();
  const controller = createReorderController({
    getLinks: () => links,
    setLinks: cacheWrite,
    rerender: render,
    onCommit: async (next) => {
      sent.push(next);
      return sent.length === 1 ? pending.promise : null;
    },
  });
  controller.enter();
  controls.mock.lastCall?.[2].onToggle();
  const draft = [{ ...link, visible: false }];
  expect(render).toHaveBeenLastCalledWith(draft);
  expect(cacheWrite).not.toHaveBeenCalled();
  const saving = controller.exit(true);
  expect(controller.isActive()).toBe(true);
  expect(save).toMatchObject({ textContent: 'Saving…', disabled: true });
  expect(cancel.disabled).toBe(true);
  await controller.exit(false);
  await controller.exit(true);
  expect(sent).toEqual([draft]);

  pending.resolve('Save failed. Select Save to try again.');
  await saving;
  expect(controller.isActive()).toBe(true);
  expect(hud.dataset).toEqual({ state: 'error' });
  expect(note.textContent).toContain('Save failed');
  expect(save).toMatchObject({ textContent: 'Save', disabled: false });
  expect(focusTrail.at(-1)).toBe('save');
  expect(links).toEqual([link]);
  expect(cacheWrite).not.toHaveBeenCalled();

  await controller.exit(true);
  expect(sent).toEqual([draft, draft]);
  expect(cacheWrite).toHaveBeenCalledExactlyOnceWith(draft);
  expect(controller.isActive()).toBe(false);
  expect(hud.hidden).toBe(true);
  expect(focusTrail.at(-1)).toBe('trigger');
});

it('discards an unsaved draft on cancel without writing the public links', async () => {
  setupHud(true);
  const controls = vi.spyOn(roomControls, 'addRoomControls').mockImplementation(() => {});
  const setLinks = vi.fn();
  const onCommit = vi.fn();
  const rerender = vi.fn();
  const controller = createReorderController({ getLinks: () => [link], setLinks, onCommit, rerender });
  controller.enter();
  controls.mock.lastCall?.[2].onToggle();
  await controller.exit(false);
  expect(onCommit).not.toHaveBeenCalled();
  expect(setLinks).not.toHaveBeenCalled();
  expect(rerender).toHaveBeenLastCalledWith();
});

function drawerDeps(post: VaultDrawerDeps['postVault']): VaultDrawerDeps {
  return {
    getLinks: () => [link], setLinks: () => {},
    getBioQuote: () => '', setBioQuote: () => {},
    getSpotifyMode: () => 'auto', setSpotifyMode: () => {},
    getLiveFeatures: allFeaturesTrue, setLiveFeatures: () => {},
    showToast: vi.fn(), rerender: () => {},
    onStartReorder: () => {}, onExitReorder: async () => {}, postVault: post,
    fetchVisitors: async () => 0, resetVisitors: async () => 'ok',
  };
}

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
  const drawer = createVaultDrawer(drawerDeps(postVault));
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

it('queues later saves until an earlier failure resolves and reports partial success', async () => {
  setupHud();
  const pending = Promise.withResolvers<VaultWriteResult>();
  const post = vi.fn<VaultDrawerDeps['postVault']>()
    .mockReturnValueOnce(pending.promise).mockResolvedValueOnce('mirror-failed');
  const deps = drawerDeps(post);
  const drawer = createVaultDrawer(deps);
  const first = drawer.commitLinks([link]);
  const later = drawer.commitLinks([{ ...link, title: 'Second' }]);
  await Promise.resolve();
  expect(post).toHaveBeenCalledExactlyOnceWith({ links: [link] });
  pending.resolve('error');
  expect(await first).toContain('Save failed');
  expect(await later).toBeNull();
  expect(post).toHaveBeenLastCalledWith({ links: [{ ...link, title: 'Second' }] });
  expect(deps.showToast).toHaveBeenCalledExactlyOnceWith('Changes saved. GitHub mirror failed.');
});

type VaultWriteResult = Awaited<ReturnType<typeof postVault>>;

it.each([
  [503, { ok: false }, 'error'],
  [200, { ok: true, saved: { redis: false, github: true } }, 'error'],
  [200, { ok: true, saved: { redis: true }, mirror: 'failed' }, 'mirror-failed'],
  [200, { ok: true, saved: { redis: true }, mirror: 'skipped' }, 'ok'],
])('checks the persistence result for HTTP %i with %j', async (status, body, result) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
  expect(await postVault({})).toBe(result);
});
