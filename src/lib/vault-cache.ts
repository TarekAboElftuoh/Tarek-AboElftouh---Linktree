// Non-sensitive local cache for public /api/vault-data state to prevent default-to-Vault flash on reload.

import { normalizeLinks, resolveSpotifyMode } from './config';
import type { ConfiguredLink, LinkItem, SpotifyMode, VaultData, VaultLiveFeatures } from './types';

export const VAULT_CACHE_KEY = 'ta13_vault_cache_v1';

export interface CachedVaultState {
  links: ConfiguredLink[];
  bioQuote: string;
  spotifyMode: SpotifyMode;
  liveFeatures: VaultLiveFeatures;
}

const FEATURE_KEYS: readonly (keyof VaultLiveFeatures)[] = [
  'discordStatusEnabled',
  'codingEnabled',
  'streamEnabled',
  'githubEnabled',
  'psnEnabled',
];

export function resolveLiveFeatures(
  raw: Partial<VaultLiveFeatures> | null | undefined,
  fallback: VaultLiveFeatures,
): VaultLiveFeatures {
  const next = { ...fallback };
  if (!raw || typeof raw !== 'object') return next;
  for (const key of FEATURE_KEYS) {
    if (typeof raw[key] === 'boolean') next[key] = raw[key];
  }
  return next;
}

export function readVaultCache(
  baseLinks: readonly LinkItem[],
  defaultFeatures: VaultLiveFeatures,
): CachedVaultState | null {
  try {
    const raw = localStorage.getItem(VAULT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VaultData> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      links: normalizeLinks(baseLinks, Array.isArray(parsed.links) ? parsed.links : undefined),
      bioQuote: typeof parsed.bioQuote === 'string' ? parsed.bioQuote.slice(0, 90) : '',
      spotifyMode: resolveSpotifyMode(parsed.spotifyMode, parsed.spotifyEnabled),
      liveFeatures: resolveLiveFeatures(parsed.liveFeatures, defaultFeatures),
    };
  } catch {
    return null;
  }
}

export function writeVaultCache(payload: {
  links: readonly ConfiguredLink[] | null;
  bioQuote: string;
  spotifyMode: SpotifyMode;
  liveFeatures: VaultLiveFeatures;
}): void {
  try {
    const safeLinks = Array.isArray(payload.links)
      ? payload.links.map(({ id, title, subtitle, url, visible, group, order }) => ({
          id, title, subtitle, url, visible, group, order,
        }))
      : null;
    localStorage.setItem(VAULT_CACHE_KEY, JSON.stringify({
      links: safeLinks,
      bioQuote: payload.bioQuote,
      spotifyMode: payload.spotifyMode,
      liveFeatures: payload.liveFeatures,
    }));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function linksMatch(a: readonly ConfiguredLink[], b: readonly ConfiguredLink[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id || x.title !== y.title || x.subtitle !== y.subtitle ||
      x.url !== y.url || x.visible !== y.visible || x.group !== y.group || x.order !== y.order
    ) return false;
  }
  return true;
}
