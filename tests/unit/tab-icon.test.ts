import { describe, expect, it, vi } from 'vitest';
import { createPresenceView } from '../../src/features/grid/presence-view';
import { mapLanyardPresence, mapSteamPresence } from '../../src/features/presence/presence-state';
import { paintTabIcon } from '../../src/features/grid/tab-icon';

function tab(href: string) {
  const link = {
    href,
    getAttribute: () => link.href,
    setAttribute: vi.fn((_name: string, value: string) => { link.href = value; }),
  };
  vi.stubGlobal('document', { querySelector: () => link });
  return link;
}

describe('tab icon', () => {
  it('is stone when nothing is live and lit at every live tier', () => {
    const link = tab('/favicon.svg');
    paintTabIcon(0);
    expect(link.href).toBe('/favicon-offline.svg');
    for (const tier of [1, 2, 3]) {
      paintTabIcon(0);
      paintTabIcon(tier);
      expect(link.href).toBe('/favicon.svg');
    }
  });

  it('writes only when the icon changes', () => {
    const link = tab('/favicon.svg');
    paintTabIcon(2);
    paintTabIcon(3);
    expect(link.setAttribute).not.toHaveBeenCalled();
    paintTabIcon(0);
    paintTabIcon(0);
    expect(link.setAttribute).toHaveBeenCalledTimes(1);
  });

  it('does nothing on a page without an icon link', () => {
    vi.stubGlobal('document', { querySelector: () => null });
    expect(() => paintTabIcon(1)).not.toThrow();
  });
});

const now = 1_800_000_000_000;
const spotify = {
  song: 'Track',
  artist: 'Artist',
  track_id: 'track123',
  album_art_url: 'https://i.scdn.co/image/cover',
  timestamps: { start: now - 2000, end: now + 6000 },
};
const steam = { ok: true, source: 'api', updatedAt: new Date(now).toISOString() };

it('dims the header mark and favicon as soon as Discord goes offline while Spotify plays', () => {
  const makeRoom = (id: string) => ({
    id, hidden: false, dataset: { level: '0' },
    querySelector: () => null,
    hasAttribute: () => false,
    toggleAttribute: vi.fn(),
    compareDocumentPosition: () => 0,
    style: { setProperty: vi.fn() },
  });
  const rooms = new Map(['room-discord', 'room-steam', 'room-spotify'].map((id) => [id, makeRoom(id)]));
  const root = { dataset: {}, toggleAttribute: vi.fn(), hasAttribute: () => false };
  const icon = { getAttribute: () => null, setAttribute: vi.fn() };
  const wall = { dataset: {}, querySelectorAll: () => [], querySelector: () => null };
  vi.stubGlobal('Node', { DOCUMENT_POSITION_FOLLOWING: 4 });
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: true }),
    clearTimeout: vi.fn(), clearInterval: vi.fn(), setInterval: vi.fn(),
  });
  vi.stubGlobal('document', {
    documentElement: root, hidden: false, addEventListener: vi.fn(),
    getElementById: (id: string) => rooms.get(id) ?? null,
    querySelector: () => icon,
  });

  try {
    const view = createPresenceView(wall as unknown as HTMLElement);
    const update = (discord_status: string) => view.update({
      ...mapLanyardPresence({ discord_status, listening_to_spotify: true, spotify }, now),
      steam: mapSteamPresence({ ...steam, status: 'offline' }, now),
    }, [], 'auto', {
      discordStatusEnabled: true, codingEnabled: true, streamEnabled: true, githubEnabled: true, psnEnabled: true,
    });

    update('online');
    expect(root.toggleAttribute).toHaveBeenLastCalledWith('data-brand-online', true);
    expect(icon.setAttribute).toHaveBeenLastCalledWith('href', '/favicon.svg');

    update('offline');
    expect(rooms.get('room-spotify')?.dataset.level).toBe('0');
    expect(root.dataset).toHaveProperty('tier', '0');
    expect(root.toggleAttribute).toHaveBeenLastCalledWith('data-brand-online', false);
    expect(icon.setAttribute).toHaveBeenLastCalledWith('href', '/favicon-offline.svg');
  } finally {
    vi.unstubAllGlobals();
  }
});
