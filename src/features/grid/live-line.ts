// The one quiet line under the name on phones: what is live right now, and the way to it.

import { setUseIcon } from '../../lib/icons';
import type { VaultLiveFeatures } from '../../lib/types';
import type { PresenceState } from '../presence/presence-state';
import { readDiscord, readSteam } from './presence-view';
import { CHECKING, fadeIn } from './status-text';

export interface LiveLine {
  room: string;
  level: number;
  shape: string;
  text: string;
}

/** The brightest visible room speaks. On a tie, a game beats music and Steam beats Discord. */
export function readLive(
  presence: PresenceState,
  features: VaultLiveFeatures,
  isShown: (roomId: string) => boolean,
  blank: PresenceState | null = null,
): LiveLine | null {
  const lines: LiveLine[] = [];

  function service(room: string, name: string, view: ReturnType<typeof readSteam>, pending: boolean): void {
    let text = view.level ? `${view.word} on ${name}` : view.word;
    if (view.level === 3 && view.doing) text = `${view.word}: ${view.doing}`;
    lines.push({ room, level: view.level, shape: view.shape, text: pending ? CHECKING : text });
  }

  service('room-steam', 'Steam', readSteam(presence.steam), presence.steam === blank?.steam);
  if (features.psnEnabled && presence.playstation.status === 'active') {
    const { game } = presence.playstation;
    lines.push({ room: 'room-playstation', level: 3, shape: 'active', text: game ? `In game: ${game}` : 'Playing on PlayStation' });
  }
  if (presence.discord.status !== 'offline' && presence.spotify.status === 'playing') {
    lines.push({ room: 'room-spotify', level: 2.5, shape: 'active', text: `Listening to ${presence.spotify.track}` });
  }
  service('room-discord', 'Discord', readDiscord(presence, features), presence.discord === blank?.discord);

  // Unlit lines: not answered yet, then a known "offline", then "unavailable".
  const rank = ({ level, shape, text }: LiveLine): number =>
    level || (text === CHECKING ? 0.5 : shape === 'offline' ? 0.25 : 0);
  return lines
    .filter(({ room }) => isShown(room))
    .reduce<LiveLine | null>((best, line) => (!best || rank(line) > rank(best) ? line : best), null);
}

function shownRoom(id: string): HTMLElement | null {
  const room = document.getElementById(id);
  return room && !room.closest('[hidden]') ? room : null;
}

export function initLiveLine() {
  const line = document.getElementById('liveLine');
  const words = line?.querySelector<HTMLElement>('.live-words');
  let target = '';

  // As in the rooms: the last state painted during startup is the one nobody has answered yet.
  let starting = true;
  let blank: PresenceState | null = null;
  queueMicrotask(() => { starting = false; });

  line?.addEventListener('click', () => {
    const room = shownRoom(target);
    if (!room) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    room.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    room.querySelector<HTMLElement>('.door')?.focus({ preventScroll: true });
  });

  /** Call after the grid has painted, because a line only speaks for a room on show. */
  function update(presence: PresenceState, features: VaultLiveFeatures): void {
    if (starting) blank = presence;
    if (!line || !words) return;
    const live = readLive(presence, features, (id) => Boolean(shownRoom(id)), blank);
    // Its 44px stay reserved even when no live room is on the wall.
    line.toggleAttribute('data-empty', !live || live.text === CHECKING);
    if (!live) return;
    target = live.room;
    line.dataset.level = String(Math.floor(live.level));
    if (words.textContent !== live.text) {
      const settled = words.textContent !== CHECKING;
      words.textContent = live.text;
      if (settled) fadeIn(words);
    }
    setUseIcon(line.querySelector('svg'), `s-${live.shape}`);
  }

  return { update };
}
