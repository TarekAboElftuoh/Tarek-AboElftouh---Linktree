import { beforeEach, describe, expect, it } from 'vitest';
import defaultLinks from '../../data/links.json';
import { normalizeLinks } from '../../src/lib/config';
import type { LinkItem, VaultLiveFeatures } from '../../src/lib/types';
import {
  linksMatch,
  readVaultCache,
  VAULT_CACHE_KEY,
  writeVaultCache,
} from '../../src/lib/vault-cache';

const baseLinks = defaultLinks as LinkItem[];
const defaults: VaultLiveFeatures = {
  discordStatusEnabled: true,
  codingEnabled: true,
  streamEnabled: true,
  githubEnabled: true,
  psnEnabled: true,
};

function makeStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
  };
}

describe('vault-cache', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: makeStorage(),
      configurable: true,
    });
  });

  it('returns null on empty or corrupted cache', () => {
    expect(readVaultCache(baseLinks, defaults)).toBeNull();
    localStorage.setItem(VAULT_CACHE_KEY, '{bad json');
    expect(readVaultCache(baseLinks, defaults)).toBeNull();
    localStorage.setItem(VAULT_CACHE_KEY, '[]');
    expect(readVaultCache(baseLinks, defaults)).toBeNull();
  });

  it('round-trips reordered links, handles, bio quote, spotify mode, and features', () => {
    const normalized = normalizeLinks(baseLinks);
    const reordered = [...normalized].reverse().map((link, order) => ({
      ...link,
      order,
      subtitle: link.id === 'card-facebook' ? '@custom_fb' : link.subtitle,
    }));

    writeVaultCache({
      links: reordered,
      bioQuote: 'Vault bio',
      spotifyMode: 'compact',
      liveFeatures: { ...defaults, githubEnabled: false },
    });

    const cached = readVaultCache(baseLinks, defaults);
    expect(cached).not.toBeNull();
    expect(cached?.links[0].id).toBe(reordered[0].id);
    expect(cached?.links.find((l) => l.id === 'card-facebook')?.subtitle).toBe('@custom_fb');
    expect(cached?.bioQuote).toBe('Vault bio');
    expect(cached?.spotifyMode).toBe('compact');
    expect(cached?.liveFeatures.githubEnabled).toBe(false);
    expect(linksMatch(cached!.links, reordered)).toBe(true);
  });

  it('rejects unsafe cached URLs and falls back to base link URL', () => {
    const fb = baseLinks.find((l) => l.id === 'card-facebook')!;
    localStorage.setItem(VAULT_CACHE_KEY, JSON.stringify({
      links: [{ id: 'card-facebook', url: 'javascript:alert(1)', subtitle: '@ok', visible: true, group: 'follow', order: 0 }],
    }));

    const cached = readVaultCache(baseLinks, defaults);
    expect(cached?.links.find((l) => l.id === 'card-facebook')?.url).toBe(fb.url);
  });
});
