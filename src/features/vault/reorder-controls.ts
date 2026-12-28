import { el } from '../../lib/dom';
import { useIcon } from '../../lib/icons';
import type { ConfiguredLink } from '../../lib/types';
import { attachPointerDrag, type DragDropResult } from './drag';
import { GROUP_LABELS, GROUPS } from './index';

interface RoomControls {
  wall: HTMLElement;
  signal: AbortSignal;
  first: boolean;
  last: boolean;
  onMove: (delta: -1 | 1, focusSelector: string) => void;
  onDrop: (result: DragDropResult) => void;
  onToggle: () => void;
  onGroupChange: (group: ConfiguredLink['group']) => void;
}

export function addRoomControls(room: HTMLElement, link: ConfiguredLink, opts: RoomControls): void {
  const { signal } = opts;
  room.hidden = false;
  room.toggleAttribute('data-off', !link.visible);
  const door = room.querySelector<HTMLElement>('.door');
  if (door) door.inert = true;

  const grip = el('button', 'grip');
  grip.type = 'button';
  grip.setAttribute('aria-label', `Drag ${link.title}`);
  grip.append(useIcon('i-grip'));
  grip.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      opts.onMove(-1, '.grip');
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      opts.onMove(1, '.grip');
    }
  }, { signal });
  attachPointerDrag(grip, room, link.id, {
    root: opts.wall,
    itemSelector: '.room:not([data-fixed])',
    zoneSelector: '.rooms[data-drop-zone]',
    signal,
    onDrop: opts.onDrop,
  });

  const tools = el('div', 'tools');
  const moves = el('div', 'moves');
  const makeMove = (dir: -1 | 1, sym: string, edge: boolean) => {
    const btn = el('button', 'move');
    btn.type = 'button';
    btn.dataset.dir = dir < 0 ? 'prev' : 'next';
    btn.setAttribute('aria-label', `Move ${link.title} ${dir < 0 ? 'earlier' : 'later'}`);
    if (edge) btn.setAttribute('aria-disabled', 'true');
    btn.append(useIcon(sym));
    btn.addEventListener('click', () => {
      if (!edge) opts.onMove(dir, `.move[data-dir="${btn.dataset.dir}"]`);
    }, { signal });
    return btn;
  };
  moves.append(makeMove(-1, 'i-prev', opts.first), makeMove(1, 'i-next', opts.last));

  const visBtn = el('button', 'btn', link.visible ? 'Hide' : 'Show');
  visBtn.type = 'button';
  visBtn.setAttribute('aria-label', `${link.visible ? 'Hide' : 'Show'} ${link.title}`);
  visBtn.addEventListener('click', opts.onToggle, { signal });

  const menu = el('span', 'menu');
  const select = el('select');
  select.setAttribute('aria-label', `Group for ${link.title}`);
  for (const group of GROUPS) {
    const opt = el('option', '', GROUP_LABELS[group]);
    opt.value = group;
    opt.selected = group === link.group;
    select.append(opt);
  }
  select.addEventListener('change', () => {
    const group = GROUPS.find((g) => g === select.value);
    if (group && group !== link.group) opts.onGroupChange(group);
  }, { signal });
  menu.append(select, useIcon('i-next'));

  tools.append(moves, visBtn, menu);
  room.append(grip, tools);
}
