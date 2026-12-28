// Once per session the rooms settle back into the wall. Words and links never wait for it.

import { prefersCalm } from './spotify-view';

const SEEN_KEY = 'ta13_opened';
const WHOLE_MS = 600;

function firstVisit(): boolean {
  try {
    if (sessionStorage.getItem(SEEN_KEY)) return false;
    sessionStorage.setItem(SEEN_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export function createEntrance(wall: HTMLElement) {
  const root = document.documentElement;
  let start: number | null = null;

  /** Call right after rooms are built: rooms that hydration replaces join at the same moment. */
  function pace(): void {
    if (start === null) {
      start = performance.now();
      if (prefersCalm() || !firstVisit()) return;
      root.dataset.opening = '';
      window.setTimeout(() => { delete root.dataset.opening; }, WHOLE_MS + 100);
    }
    wall.style.setProperty('--elapsed', `${Math.round(start - performance.now())}ms`);
  }

  return { pace };
}
