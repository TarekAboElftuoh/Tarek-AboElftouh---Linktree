// On-page Reorder Mode: pointer drag + 44px move/hide/group controls + sticky Save/Cancel bar.

import { el } from '../../lib/dom';
import type { ConfiguredLink } from '../../lib/types';
import { announce } from '../grid/feedback';
import { settle } from '../grid/slots';
import { GROUP_LABELS, placeLink } from './index';
import { addRoomControls } from './reorder-controls';

export interface ReorderDeps {
  getLinks: () => ConfiguredLink[];
  setLinks: (links: ConfiguredLink[]) => void;
  rerender: () => void;
  onCommit: (links: ConfiguredLink[]) => Promise<string | null>;
}

export interface ReorderController {
  isActive: () => boolean;
  enter: () => void;
  exit: (commit?: boolean) => Promise<void>;
  sync: () => void;
}

export function swapLinks<T>(items: T[], fromIdx: number, toIdx: number): T[] {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length) return items.slice();
  const next = items.slice();
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

function countChanges(a: readonly ConfiguredLink[], b: readonly ConfiguredLink[]): number {
  let diff = 0;
  for (let i = 0; i < b.length; i += 1) {
    const prev = a[i];
    if (!prev || prev.id !== b[i].id || prev.group !== b[i].group || prev.visible !== b[i].visible) diff += 1;
  }
  return diff;
}

export function createReorderController(deps: ReorderDeps): ReorderController {
  let active = false;
  let saving = false;
  let saveError: string | null = null;
  let ac: AbortController | null = null;
  let snapshot: ConfiguredLink[] = [];

  const wall = () => document.getElementById('wall');
  const hud = () => document.getElementById('gridReorderHUD');
  const note = () => document.getElementById('benchNote');
  const doneBtn = () => document.getElementById('hudDoneBtn') as HTMLButtonElement | null;
  const cancelBtn = () => document.getElementById('hudCancelBtn') as HTMLButtonElement | null;

  const updateNote = () => {
    const node = note();
    if (!node) return;
    const n = countChanges(snapshot, deps.getLinks());
    node.textContent = saveError ?? (n === 0 ? 'Drag grips or use buttons' : `${n} ${n === 1 ? 'change' : 'changes'}`);
  };

  const setSaving = (value: boolean) => {
    saving = value;
    const done = doneBtn();
    const cancel = cancelBtn();
    const w = wall();
    if (done) {
      done.disabled = value;
      done.textContent = value ? 'Saving…' : 'Save';
    }
    if (cancel) cancel.disabled = value;
    if (w) w.inert = value;
  };

  const applyChange = (links: ConfiguredLink[], id: string, message: string, focusSelector?: string) => {
    deps.setLinks(links);
    deps.rerender();
    announce(message);
    if (focusSelector) {
      wall()?.querySelector<HTMLElement>(`.room[data-id="${CSS.escape(id)}"] ${focusSelector}`)?.focus();
    }
  };

  const cleanupControls = () => {
    ac?.abort();
    ac = null;
    const w = wall();
    if (!w) return;
    w.querySelectorAll('.room > .grip, .room > .tools, .rooms > .vacancy').forEach((n) => n.remove());
    w.querySelectorAll<HTMLElement>('.door').forEach((d) => { d.inert = false; });
    const lintel = document.querySelector<HTMLElement>('.lintel');
    if (lintel) lintel.inert = false;
  };

  const moveWithinGroup = (id: string, delta: -1 | 1, focusSelector: string) => {
    const links = deps.getLinks();
    const link = links.find((l) => l.id === id);
    if (!link) return;
    const groupIds = links.filter((l) => l.group === link.group && l.id !== 'card-playstation').map((l) => l.id);
    const pos = groupIds.indexOf(id);
    const nextPos = pos + delta;
    if (pos < 0 || nextPos < 0 || nextPos >= groupIds.length) return;
    const fromIdx = links.findIndex((l) => l.id === id);
    const toIdx = links.findIndex((l) => l.id === groupIds[nextPos]);
    const updated = swapLinks(links, fromIdx, toIdx).map((l, order) => ({ ...l, order }));
    applyChange(updated, id, `Moved ${link.title} ${delta < 0 ? 'earlier' : 'later'} in ${GROUP_LABELS[link.group]}`, focusSelector);
  };

  const bindActive = () => {
    cleanupControls();
    if (!active) return;
    const w = wall();
    if (!w) return;

    ac = new AbortController();
    const { signal } = ac;
    const lintel = document.querySelector<HTMLElement>('.lintel');
    if (lintel) lintel.inert = true;

    doneBtn()?.addEventListener('click', () => { void exit(true); }, { signal });
    cancelBtn()?.addEventListener('click', () => { void exit(false); }, { signal });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !saving && !document.documentElement.hasAttribute('data-dragging')) {
        e.preventDefault();
        void exit(false);
      }
    }, { signal });

    const links = deps.getLinks();
    const linkMap = new Map(links.map((l) => [l.id, l]));

    for (const cluster of w.querySelectorAll<HTMLElement>('.cluster')) cluster.hidden = false;

    for (const list of w.querySelectorAll<HTMLElement>('.rooms[data-group]')) {
      const rooms = Array.from(list.querySelectorAll<HTMLElement>(':scope > .room:not([data-fixed])'));
      rooms.forEach((room, idx) => {
        const id = room.dataset.id;
        if (!id) return;
        const link = linkMap.get(id);
        if (!link) return;

        addRoomControls(room, link, {
          wall: w,
          signal,
          first: idx === 0,
          last: idx === rooms.length - 1,
          onMove: (delta, selector) => moveWithinGroup(id, delta, selector),
          onDrop: ({ draggedId, targetGroup, targetId, position }) => {
            const next = placeLink(deps.getLinks(), draggedId, targetGroup, targetId, position);
            applyChange(next, id, `Moved ${link.title} to ${GROUP_LABELS[targetGroup]}`, '.grip');
          },
          onToggle: () => {
            const next = deps.getLinks().map((l) => (l.id === id ? { ...l, visible: !l.visible } : l));
            applyChange(next, id, `${link.title} ${link.visible ? 'hidden' : 'shown'}`, '.tools > .btn');
          },
          onGroupChange: (group) => {
            const next = placeLink(deps.getLinks(), id, group, null, 'after');
            applyChange(next, id, `Moved ${link.title} to ${GROUP_LABELS[group]}`, '.tools select');
          },
        });
      });

      const vacancy = el('li', 'vacancy', 'Drop a link here');
      list.append(vacancy);
    }

    updateNote();
  };

  const enter = () => {
    if (active) return;
    active = true;
    saveError = null;
    snapshot = deps.getLinks().map((l) => ({ ...l }));
    document.documentElement.dataset.reordering = '';
    const bar = hud();
    if (bar) { bar.hidden = false; bar.inert = false; delete bar.dataset.state; }
    bindActive();
    doneBtn()?.focus();
  };

  const exit = async (commit = false) => {
    if (!active || saving) return;
    const links = deps.getLinks();
    const bar = hud();
    if (commit && countChanges(snapshot, links) > 0) {
      saveError = null;
      if (bar) delete bar.dataset.state;
      updateNote();
      setSaving(true);
      announce('Saving changes');
      try {
        saveError = await deps.onCommit(links);
      } catch {
        saveError = 'Save failed. Select Save to try again.';
      } finally {
        setSaving(false);
      }
      if (saveError) {
        if (bar) bar.dataset.state = 'error';
        updateNote();
        announce(saveError);
        doneBtn()?.focus();
        return;
      }
    }
    active = false;
    cleanupControls();
    delete document.documentElement.dataset.reordering;
    if (bar) { bar.hidden = true; bar.inert = true; delete bar.dataset.state; }
    if (!commit && snapshot.length) deps.setLinks(snapshot);
    deps.rerender();
    settle(wall());
    snapshot = [];
    document.getElementById('statusTrigger')?.focus();
  };

  return { isActive: () => active, enter, exit, sync: () => { if (active) bindActive(); } };
}
