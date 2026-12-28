// Spotify room view: 4 modes (auto, always, compact, hidden), album art, link, and progress bar.

import { sanitizeUrl } from '../../lib/dom';
import type { SpotifyMode } from '../../lib/types';
import { getSpotifyProgress, type SpotifyPresence } from '../presence/presence-state';

type Track = Extract<SpotifyPresence, { status: 'playing' }>;

// Lanyard goes quiet between songs. The finished one stays this long, so the room never blinks.
const HOLD_MS = 8000;
const COVER_WAIT_MS = 1200;
const TURN_MS = 160;

export const prefersCalm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise<void>((done) => { window.setTimeout(done, ms); });

function coverUrl(track: Track): string | null {
  const url = track.albumArtUrl ? sanitizeUrl(track.albumArtUrl) : null;
  return url?.startsWith('https:') ? url : null;
}

function write(room: HTMLElement, track: Track | null, silence: string): void {
  const door = room.querySelector<HTMLAnchorElement>('.door');
  const nameEl = room.querySelector('.name');
  const toldEl = room.querySelector('.told');
  if (!door || !nameEl || !toldEl) return;

  const href = track ? sanitizeUrl(track.trackUrl) : null;
  if (href?.startsWith('https:')) {
    door.href = href;
    door.target = '_blank';
    door.rel = 'noopener noreferrer';
  } else {
    for (const attr of ['href', 'target', 'rel']) door.removeAttribute(attr);
  }
  if (track) door.setAttribute('aria-description', 'Playing on Spotify');
  else door.removeAttribute('aria-description');
  nameEl.textContent = track ? track.track : 'Spotify';
  toldEl.textContent = track ? track.artist : silence;

  // The same image element turns from cover to cover, so it can fade and never reloads.
  const cover = track ? coverUrl(track) : null;
  let art = door.querySelector<HTMLImageElement>('.art');
  if (!cover) art?.remove();
  else {
    if (!art) {
      art = document.createElement('img');
      art.className = 'art';
      art.alt = '';
      door.prepend(art);
    }
    if (art.src !== cover) art.src = cover;
  }
  room.querySelector('.glyph')?.toggleAttribute('hidden', Boolean(cover));
  room.querySelector('.track')?.toggleAttribute('hidden', !track);
}

export function createSpotifyView(wall: HTMLElement, refresh: () => void) {
  let last: Track | null = null;
  let holdUntil = 0;
  let holdTimer: number | undefined;
  let progressTimer: number | undefined;
  let painted: { room: HTMLElement; key: string } | null = null;
  let turn = 0;
  let turning = false;

  function drawProgress(): void {
    const fill = document.getElementById('track');
    if (!fill || !last || turning) return;
    const { fraction } = getSpotifyProgress(last);
    fill.style.setProperty('--progress', String(Math.min(1, Math.max(0, fraction))));
  }

  // A held song has stopped, so its line stands still.
  function syncTimer(): void {
    window.clearInterval(progressTimer);
    if (!last || holdUntil || document.hidden) return;
    drawProgress();
    progressTimer = window.setInterval(drawProgress, 1000);
  }

  document.addEventListener('visibilitychange', syncTimer);

  // The deadline is set once and counts from the song's own end: repaints cannot extend it,
  // and a tab that wakes up late does not bring back an old song.
  function trackToShow(spotify: SpotifyPresence, clearNow: boolean): Track | null {
    window.clearTimeout(holdTimer);
    if (clearNow) {
      holdUntil = 0;
      last = null;
      return null;
    }
    if (spotify.status === 'playing') {
      holdUntil = 0;
      last = spotify;
      return last;
    }
    if (!last) return null;
    if (!holdUntil) {
      drawProgress();
      holdUntil = Math.min(Date.now(), last.timestamps.end) + HOLD_MS;
    }
    const left = holdUntil - Date.now();
    if (left > 0) {
      holdTimer = window.setTimeout(refresh, left);
      return last;
    }
    holdUntil = 0;
    last = null;
    return null;
  }

  // Next song: wait for its cover, dim the old words, then let the new ones come up.
  async function turnTo(room: HTMLElement, track: Track): Promise<void> {
    const mine = ++turn;
    turning = true;
    const cover = coverUrl(track);
    if (cover) {
      const ahead = new Image();
      ahead.src = cover;
      await Promise.race([ahead.decode().catch(() => undefined), wait(COVER_WAIT_MS)]);
      if (mine !== turn) return;
    }
    room.dataset.turning = '';
    await wait(TURN_MS);
    if (mine !== turn) return;
    write(room, track, '');
    turning = false;
    drawProgress();
    delete room.dataset.turning;
  }

  // Returns true while the room shows a song, so the caller can light it.
  function paint(spotify: SpotifyPresence, mode: SpotifyMode, silence: string, clearNow = false): boolean {
    wall.dataset.spotifyMode = mode;
    const track = trackToShow(spotify, clearNow);
    const room = document.getElementById('room-spotify');
    if (!room) return false;

    const wasShowing = !room.hidden && !room.hasAttribute('data-blind');
    room.hidden = mode === 'hidden' || (mode === 'auto' && !track);
    room.toggleAttribute('data-blind', !track);

    const key = track ? track.trackUrl : silence;
    const sameRoom = painted?.room === room;
    if (!sameRoom || painted?.key !== key) {
      painted = { room, key };
      if (track && sameRoom && wasShowing && !room.hidden && !prefersCalm()) {
        void turnTo(room, track);
      } else {
        turn += 1;
        turning = false;
        delete room.dataset.turning;
        write(room, track, silence);
      }
    }
    // A re-rendered room starts with an empty line, also while its song is held.
    if (!sameRoom && holdUntil) drawProgress();
    syncTimer();
    return Boolean(track);
  }

  return { paint };
}
