// Live presence view: room states, PlayStation, the header (quote, Twitch), and its tier.

import { el, sanitizeUrl } from '../../lib/dom';
import { setUseIcon, useIcon } from '../../lib/icons';
import type { ConfiguredLink, SpotifyMode, VaultLiveFeatures } from '../../lib/types';
import {
  resolveDiscordGame,
  type DiscordPresence,
  type PresenceState,
  type SteamPresence,
} from '../presence/presence-state';
import { createRoomLight } from './room-light';
import { settle } from './slots';
import { createSpotifyView } from './spotify-view';
import { CHECKING, fadeIn } from './status-text';
import { paintTabIcon } from './tab-icon';

interface RoomView {
  level: number;
  shape: string;
  word: string;
  doing?: string;
  emoji?: { name: string | null; url: string | null } | null;
}

interface Stream { href: string; title: string }

const DISCORD_MAP: Record<DiscordPresence['status'], { level: number; shape: string; word: string }> = {
  online: { level: 2, shape: 'online', word: 'Online' },
  idle: { level: 1, shape: 'idle', word: 'Away' },
  dnd: { level: 1, shape: 'dnd', word: 'Do not disturb' },
  offline: { level: 0, shape: 'offline', word: 'Offline' },
  unavailable: { level: 0, shape: 'unavailable', word: 'Status unavailable' },
};

export function readDiscord(
  presence: PresenceState,
  features: Pick<VaultLiveFeatures, 'discordStatusEnabled' | 'codingEnabled'>,
): RoomView {
  const base = DISCORD_MAP[presence.discord.status];
  if (!base.level) return base;
  const activeGame = resolveDiscordGame(presence);
  if (activeGame) return { level: 3, shape: 'active', word: 'Playing', doing: activeGame };
  if (features.codingEnabled && presence.discord.coding) {
    return { ...base, doing: presence.discord.coding };
  }
  if (features.discordStatusEnabled && presence.discord.customStatus) {
    return {
      ...base,
      doing: presence.discord.customStatus.text ?? '',
      emoji: presence.discord.customStatus.emoji,
    };
  }
  return base;
}

export function readSteam(steam: SteamPresence): RoomView {
  if (steam.status === 'in-game') return { level: 3, shape: 'active', word: 'In game', doing: steam.game ?? '' };
  if (steam.status === 'online') return { level: 2, shape: 'online', word: 'Online' };
  if (steam.status === 'away') return { level: 1, shape: 'idle', word: 'Away' };
  if (steam.status === 'offline') return { level: 0, shape: 'offline', word: 'Offline' };
  return { level: 0, shape: 'unavailable', word: 'Status unavailable' };
}

function paintRoomStatus(room: HTMLElement | null, view: RoomView, pending: boolean): void {
  const status = room?.querySelector('.status');
  if (!status) return;
  setUseIcon(status.querySelector<SVGSVGElement>('.shape'), `s-${view.shape}`);
  const word = status.querySelector<HTMLElement>('.word');
  if (!word) return;
  // A new or rebuilt room starts at CHECKING, so its first answer never fades.
  const settled = word.textContent !== CHECKING;
  const said = pending ? CHECKING : view.word;
  if (word.textContent !== said) {
    word.textContent = said;
    if (settled) fadeIn(word);
  }
  const doing = status.querySelector<HTMLElement>('.doing');
  if (!doing) return;
  const safeUrl = view.emoji?.url ? sanitizeUrl(view.emoji.url) : null;
  const emojiUrl = safeUrl?.startsWith('https:') ? safeUrl : '';
  const lead = emojiUrl ? '' : view.emoji?.name;
  const text = [lead, view.doing].filter(Boolean).join(' ');
  if (doing.textContent?.trim() === text.trim() && (doing.querySelector('img')?.src ?? '') === emojiUrl) return;
  doing.replaceChildren(text);
  if (emojiUrl) {
    const img = document.createElement('img');
    img.src = emojiUrl;
    img.alt = '';
    img.width = 18;
    img.height = 18;
    doing.prepend(img, text && ' ');
  }
  doing.hidden = !text && !emojiUrl;
  if (settled && !doing.hidden) fadeIn(doing);
}

// Under the name: only what has no room on the wall, which is a live Twitch stream.
function paintNow(stream: Stream | null): void {
  const now = document.getElementById('now');
  if (!now) return;
  now.hidden = !stream;
  if (!stream) return now.replaceChildren();
  // Presence updates often: reuse the link so focus and a press in progress survive.
  let link = now.querySelector<HTMLAnchorElement>('.beam');
  if (!link) {
    link = el('a', 'beam');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.level = '3';
    const title = el('span', 'beam-title');
    title.dir = 'auto';
    link.append(
      useIcon('i-twitch', 'beam-sign'),
      el('span', 'beam-word', 'Live'),
      el('span', 'sr-only', ' on Twitch: '),
      title,
      el('span', 'beam-act', 'Watch'),
      el('span', 'sr-only', ' (opens in a new tab)'),
    );
    now.replaceChildren(link);
  }
  if (link.href !== stream.href) link.href = stream.href;
  const title = link.querySelector('.beam-title');
  if (title && title.textContent !== stream.title) title.textContent = stream.title;
}

export function createPresenceView(wall: HTMLElement) {
  type UpdateArgs = [PresenceState, readonly ConfiguredLink[], SpotifyMode, VaultLiveFeatures];
  let current: UpdateArgs | null = null;
  const refresh = (): void => { if (current) update(...current); };
  const spotifyView = createSpotifyView(wall, refresh);

  // What startup painted. A service still holding that same object has not answered yet;
  // an answer or a failure always brings a new one.
  let starting = true;
  let blank: PresenceState | null = null;
  queueMicrotask(() => { starting = false; });

  const roomLight = createRoomLight(refresh);

  function update(...args: UpdateArgs): void {
    current = args;
    const [presence, links, spotifyMode, features] = args;
    if (starting) blank = presence;
    const discordRoom = document.getElementById('room-discord');
    const steamRoom = document.getElementById('room-steam');
    const psnRoom = document.getElementById('room-playstation');
    const spotifyRoom = document.getElementById('room-spotify');
    const psnLink = links.find((l) => l.id === 'card-playstation');

    const discordView = readDiscord(presence, features);
    const steamView = readSteam(presence.steam);
    paintRoomStatus(discordRoom, discordView, presence.discord === blank?.discord);
    paintRoomStatus(steamRoom, steamView, presence.steam === blank?.steam);

    const discordOffline = presence.discord.status === 'offline';
    const spotifyState = discordOffline ? { status: 'offline' as const } : presence.spotify;
    let silence = spotifyState.status === 'offline' ? 'Nothing playing' : 'Status unavailable';
    if (presence.spotify === blank?.spotify) silence = CHECKING;
    const songShown = spotifyView.paint(spotifyState, spotifyMode, silence, discordOffline);

    const psnActive = features.psnEnabled && psnLink?.visible !== false && presence.playstation.status === 'active';
    if (psnRoom) {
      psnRoom.hidden = !psnActive;
      const game = presence.playstation.status === 'active' ? presence.playstation.game : null;
      const nameEl = psnRoom.querySelector('.name');
      const toldEl = psnRoom.querySelector('.told');
      if (nameEl) nameEl.textContent = psnActive ? (game || psnLink?.title || 'PlayStation') : (psnLink?.title || 'PlayStation');
      if (toldEl) toldEl.textContent = psnActive ? 'PlayStation' : (psnLink?.subtitle.replace(/^PSN:\s*/i, '') || 'PlayStation');
    }

    let stream: Stream | null = null;
    if (features.streamEnabled && presence.twitch.status === 'live') {
      const href = sanitizeUrl(presence.twitch.url);
      if (href?.startsWith('https:')) stream = { href, title: presence.twitch.title };
    }

    const answered = [presence.discord.status, presence.steam.status].some((s) => s !== 'unavailable');
    const shown = roomLight.shine([
      [discordRoom, discordView.level], [steamRoom, steamView.level],
      [spotifyRoom, songShown ? 2 : 0], [psnRoom, psnActive ? 3 : 0],
    ], answered);
    const tier = stream || psnActive ? 3 : shown;
    const quote = document.getElementById('customBioQuote');
    if (quote) quote.hidden = !quote.textContent;
    paintNow(stream);
    document.documentElement.dataset.tier = String(tier);
    const brandTier = Math.max(Number(discordRoom?.dataset.level ?? 0), Number(steamRoom?.dataset.level ?? 0));
    document.documentElement.toggleAttribute('data-brand-online', brandTier > 0);
    paintTabIcon(brandTier);
    settle(wall);
  }

  return { update };
}
