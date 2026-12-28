// Vault entry point: secret trigger, PIN modal, drawer, API helpers, and reorder controller.

import type { ConfiguredLink, LinkGroup, SpotifyMode, VaultLiveFeatures } from '../../lib/types';
import { checkVaultSession, openPinModal } from './pin-modal';
import { createReorderController } from './reorder';
import { createVaultDrawer } from './vault-drawer';

export type VaultLink = ConfiguredLink;

export interface VaultDeps {
  getLinks: () => ConfiguredLink[];
  setLinks: (links: ConfiguredLink[]) => void;
  getBioQuote: () => string;
  setBioQuote: (q: string) => void;
  getSpotifyMode: () => SpotifyMode;
  setSpotifyMode: (mode: SpotifyMode) => void;
  getLiveFeatures: () => VaultLiveFeatures;
  setLiveFeatures: (features: VaultLiveFeatures) => void;
  showToast: (msg: string) => void;
  rerender: (draft?: readonly ConfiguredLink[]) => void;
}

export const GROUP_LABELS: Readonly<Record<LinkGroup, string>> = {
  message: 'Message',
  follow: 'Follow',
  play: 'Play',
};

export const GROUPS: readonly LinkGroup[] = ['message', 'follow', 'play'];

export const FEATURE_SWITCHES: ReadonlyArray<[keyof VaultLiveFeatures, string]> = [
  ['discordStatusEnabled', 'discordStatusSwitch'],
  ['codingEnabled', 'codingSwitch'],
  ['streamEnabled', 'streamSwitch'],
  ['githubEnabled', 'githubSwitch'],
  ['psnEnabled', 'psnSwitch'],
];

export function allFeaturesTrue(): VaultLiveFeatures {
  return {
    discordStatusEnabled: true,
    codingEnabled: true,
    streamEnabled: true,
    githubEnabled: true,
    psnEnabled: true,
  };
}

export function isSafeLinkUrl(value: string): boolean {
  if (!value || value.length > 300 || /[\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const u = new URL(value);
    return !u.username && !u.password && (u.protocol === 'https:' || u.protocol === 'mailto:');
  } catch {
    return false;
  }
}

export function isCleanTitle(value: string): boolean {
  const trimmed = value.trim();
  return Boolean(trimmed) && trimmed.length <= 60 && !/[<>\p{Cc}]/u.test(trimmed);
}

export function serializeVaultLinks(links: readonly ConfiguredLink[]) {
  return links.map((link, order) => ({
    id: link.id,
    title: link.title,
    subtitle: link.subtitle,
    url: link.url,
    visible: link.visible !== false,
    group: link.group,
    order,
  }));
}

export function placeLink(
  links: readonly ConfiguredLink[],
  draggedId: string,
  targetGroup: LinkGroup,
  targetId: string | null,
  position: 'before' | 'after',
): ConfiguredLink[] {
  const dragged = links.find((l) => l.id === draggedId);
  if (!dragged || draggedId === 'card-playstation') return links.map((l) => ({ ...l }));
  const without = links.filter((l) => l.id !== draggedId).map((l) => ({ ...l }));
  const moved: ConfiguredLink = { ...dragged, group: targetGroup };

  if (targetId && targetId !== draggedId) {
    const idx = without.findIndex((l) => l.id === targetId);
    if (idx >= 0) {
      without.splice(position === 'after' ? idx + 1 : idx, 0, moved);
      return without.map((l, order) => ({ ...l, order }));
    }
  }

  let insertAt = without.length;
  for (let i = without.length - 1; i >= 0; i -= 1) {
    if (without[i].group === targetGroup && without[i].id !== 'card-playstation') {
      insertAt = i + 1;
      break;
    }
  }
  without.splice(insertAt, 0, moved);
  return without.map((l, order) => ({ ...l, order }));
}

export type VaultWriteResult = 'ok' | 'mirror-failed' | 'unauthorized' | 'error';

export async function postVault(payload: Record<string, unknown>): Promise<VaultWriteResult> {
  try {
    const res = await fetch('/api/vault-data', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) return 'unauthorized';
    if (!res.ok) return 'error';
    const data = await res.json();
    if (data?.ok !== true || data.saved?.redis !== true) return 'error';
    return data.mirror === 'failed' ? 'mirror-failed' : 'ok';
  } catch {
    return 'error';
  }
}

async function fetchVisitors(): Promise<number | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/track-visit', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.status === 401) return 'unauthorized';
    if (!res.ok) return 'error';
    const data = (await res.json()) as { count?: number };
    return typeof data.count === 'number' ? data.count : 0;
  } catch {
    return 'error';
  }
}

async function resetVisitors(): Promise<'ok' | 'unauthorized' | 'error'> {
  try {
    const res = await fetch('/api/track-visit', {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    if (res.status === 401) return 'unauthorized';
    return res.ok ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}

export function initVault(deps: VaultDeps): void {
  try { localStorage.removeItem('ta13_is_admin'); } catch { /* storage blocked */ }
  const trigger = document.getElementById('statusTrigger');

  const reorder = createReorderController({
    getLinks: deps.getLinks,
    setLinks: deps.setLinks,
    rerender: deps.rerender,
    onCommit: (links) => drawer.commitLinks(links),
  });

  const drawer = createVaultDrawer({
    ...deps,
    onStartReorder: () => reorder.enter(),
    onExitReorder: () => reorder.exit(false),
    postVault,
    fetchVisitors,
    resetVisitors,
  });

  const openWithAuth = async (source?: HTMLElement | null) => {
    if (drawer.isOpen() || reorder.isActive()) return;
    if (await checkVaultSession()) {
      await drawer.open(source ?? trigger);
      return;
    }
    const unlocked = await openPinModal(source ?? trigger);
    if (unlocked) {
      await drawer.open(source ?? trigger);
    }
  };

  let tapCount = 0;
  let tapTimer: number | null = null;
  trigger?.addEventListener('click', () => {
    tapCount += 1;
    if (tapTimer !== null) window.clearTimeout(tapTimer);
    if (tapCount >= 3) {
      tapCount = 0;
      tapTimer = null;
      void openWithAuth(trigger);
    } else {
      tapTimer = window.setTimeout(() => {
        tapCount = 0;
        tapTimer = null;
      }, 600);
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      void openWithAuth(document.activeElement as HTMLElement | null);
    }
  });
}
