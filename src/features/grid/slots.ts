// Pours visible links into named slots and sets data-count, data-dense, and data-low.

import type { LinkGroup } from '../../lib/types';
import { measure } from './perspective';

const SLOT_TABLES: Record<LinkGroup, readonly (readonly string[])[]> = {
  message: [[], ['lead'], ['lead', 'slit'], ['lead', 'side', 'slit']],
  follow: [[], ['lead'], ['lead', 'end'], ['lead', 'side', 'end']],
  play: [[], ['lead'], ['lead', 'mid']],
};

export function linkRoomsIn(list: HTMLElement): HTMLElement[] {
  return Array.from(list.querySelectorAll<HTMLElement>(':scope > .room:not([data-fixed])'));
}

export function settle(wall: HTMLElement | null = document.getElementById('wall')): void {
  if (!wall) return;
  const reordering = document.documentElement.hasAttribute('data-reordering');

  for (const list of wall.querySelectorAll<HTMLElement>('.rooms[data-group]')) {
    const group = list.dataset.group as LinkGroup;
    const table = SLOT_TABLES[group];
    if (!table) continue;

    const visibleLinks = linkRoomsIn(list).filter((room) => !room.hidden);
    const dense = visibleLinks.length >= table.length;
    list.toggleAttribute('data-dense', dense);
    list.dataset.count = String(visibleLinks.length);

    if (dense) {
      visibleLinks.forEach((room, index) => {
        room.dataset.slot = index === 0 ? 'lead' : 'row';
      });
    } else {
      const names = table[visibleLinks.length] ?? [];
      visibleLinks.forEach((room, index) => {
        room.dataset.slot = names[index] ?? 'row';
      });
    }

    const cluster = list.closest<HTMLElement>('.cluster');
    if (cluster) {
      const hasAnyVisible = Boolean(list.querySelector(':scope > .room:not([hidden])'));
      cluster.hidden = reordering ? false : !hasAnyVisible;
    }
  }

  const playList = wall.querySelector<HTMLElement>('.rooms[data-group="play"]');
  const spotify = document.getElementById('room-spotify');
  const psn = document.getElementById('room-playstation');
  if (spotify) spotify.dataset.slot = 'slit';
  if (psn) psn.dataset.slot = !spotify || spotify.hidden ? 'slit' : 'annex';
  if (playList) {
    const lowCount = Number(Boolean(spotify && !spotify.hidden)) + Number(Boolean(psn && !psn.hidden));
    playList.dataset.low = ['none', 'one', 'both'][lowCount] ?? 'none';
  }

  measure(wall);
}
