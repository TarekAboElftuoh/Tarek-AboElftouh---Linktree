import './styles/index.css';
import defaultLinks from '../data/links.json';
import { normalizeLinks, resolveSpotifyMode } from './lib/config';
import { showToast } from './lib/dom';
import { initPwa } from './lib/pwa';
import type { ConfiguredLink, LinkItem, SpotifyMode, VaultData, VaultLiveFeatures } from './lib/types';
import { linksMatch, readVaultCache, resolveLiveFeatures, writeVaultCache } from './lib/vault-cache';
import { initShareButton } from './features/grid/feedback';
import { initLiveLine } from './features/grid/live-line';
import { initGrid } from './features/grid/render-grid';
import { initPresence } from './features/presence/index';
import { mapLanyardPresence, mapSteamPresence, type PresenceState } from './features/presence/presence-state';
import { trackVisit } from './features/presence/share';
import { allFeaturesTrue, initVault, isCleanTitle } from './features/vault/index';

const baseLinks = defaultLinks as LinkItem[];
const cachedVault = readVaultCache(baseLinks, allFeaturesTrue());

const state: {
  links: ConfiguredLink[];
  bioQuote: string;
  spotifyMode: SpotifyMode;
  liveFeatures: VaultLiveFeatures;
  presence: PresenceState;
} = {
  links: cachedVault ? cachedVault.links : normalizeLinks(baseLinks),
  bioQuote: cachedVault ? cachedVault.bioQuote : '',
  spotifyMode: cachedVault ? cachedVault.spotifyMode : 'auto',
  liveFeatures: cachedVault ? cachedVault.liveFeatures : allFeaturesTrue(),
  presence: { ...mapLanyardPresence(null), steam: mapSteamPresence(null) },
};

const wall = document.getElementById('wall');
const grid = wall ? initGrid(wall) : null;
const liveLine = initLiveLine();
const quoteEl = document.getElementById('customBioQuote');
const githubLink = document.getElementById('githubHeaderLink');

let linksEdited = false;
let bioEdited = false;
let spotifyEdited = false;
let featuresEdited = false;
let hasRendered = false;

function renderHeaderMeta(): void {
  if (quoteEl) {
    quoteEl.textContent = state.bioQuote;
    quoteEl.hidden = !state.bioQuote;
  }
  if (githubLink) {
    githubLink.hidden = !state.liveFeatures.githubEnabled;
  }
}

function rerender(): void {
  hasRendered = true;
  renderHeaderMeta();
  grid?.render(state);
  liveLine.update(state.presence, state.liveFeatures);
}

function syncVaultCache(): void {
  writeVaultCache({
    links: state.links,
    bioQuote: state.bioQuote,
    spotifyMode: state.spotifyMode,
    liveFeatures: state.liveFeatures,
  });
}

function repaintPresence(): void {
  grid?.updatePresence(state);
  liveLine.update(state.presence, state.liveFeatures);
}

function hydrateLinksWithTitles(overlay: VaultData['links']): ConfiguredLink[] {
  const normalized = normalizeLinks(baseLinks, overlay);
  if (!Array.isArray(overlay)) return normalized;
  const titles = new Map<string, string>();
  for (const item of overlay) {
    if (item && typeof item.id === 'string' && typeof item.title === 'string' && isCleanTitle(item.title)) {
      titles.set(item.id, item.title.trim());
    }
  }
  return normalized.map((link) => {
    const title = titles.get(link.id);
    return title ? { ...link, title } : link;
  });
}

async function hydrate(timeoutMs: number): Promise<void> {
  try {
    const response = await fetch('/api/vault-data', { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return;
    const data: VaultData | null = await response.json();
    if (data?.ok !== true) return;

    const nextLinks = Array.isArray(data.links)
      ? hydrateLinksWithTitles(data.links)
      : normalizeLinks(baseLinks);
    const nextBio = typeof data.bioQuote === 'string' ? data.bioQuote : '';
    const nextSpotify = resolveSpotifyMode(data.spotifyMode, data.spotifyEnabled);
    const nextFeatures = resolveLiveFeatures(data.liveFeatures, allFeaturesTrue());

    writeVaultCache({
      links: Array.isArray(data.links) ? nextLinks : null,
      bioQuote: nextBio,
      spotifyMode: nextSpotify,
      liveFeatures: nextFeatures,
    });

    const linksChanged = !linksEdited && !linksMatch(state.links, nextLinks);
    if (linksChanged) state.links = nextLinks;
    if (!bioEdited) state.bioQuote = nextBio;
    if (!spotifyEdited) state.spotifyMode = nextSpotify;
    if (!featuresEdited) state.liveFeatures = nextFeatures;

    if (!hasRendered || linksChanged) {
      rerender();
    } else {
      renderHeaderMeta();
      repaintPresence();
    }
  } catch {
    // Bundled links and live presence stay available if vault hydration fails.
  } finally {
    if (!hasRendered) rerender();
  }
}

if (cachedVault) {
  rerender();
} else {
  repaintPresence();
}
void hydrate(cachedVault ? 8000 : 2500);

initPresence((presence) => {
  state.presence = presence;
  repaintPresence();
});

initShareButton();
trackVisit();

initVault({
  getLinks: () => state.links.map((link) => ({ ...link })),
  setLinks: (links) => {
    linksEdited = true;
    state.links = links.map((link, order) => ({ ...link, order }));
    syncVaultCache();
  },
  getBioQuote: () => state.bioQuote,
  setBioQuote: (value) => {
    bioEdited = true;
    state.bioQuote = value;
    syncVaultCache();
  },
  getSpotifyMode: () => state.spotifyMode,
  setSpotifyMode: (mode) => {
    spotifyEdited = true;
    state.spotifyMode = mode;
    syncVaultCache();
  },
  getLiveFeatures: () => ({ ...state.liveFeatures }),
  setLiveFeatures: (features) => {
    featuresEdited = true;
    state.liveFeatures = { ...features };
    syncVaultCache();
  },
  showToast,
  rerender,
});

initPwa(() => !linksEdited && !bioEdited && !spotifyEdited && !featuresEdited
  && !document.querySelector('#adminVault:not([inert]), #pinDialog[open], [data-reordering]'));
