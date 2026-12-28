// Renders and updates grouped link rows in place inside the Vault drawer.

import { el } from '../../lib/dom';
import { useIcon } from '../../lib/icons';
import type { ConfiguredLink, LinkGroup } from '../../lib/types';
import { attachPointerDrag } from './drag';
import { GROUP_LABELS, GROUPS, isCleanTitle, isSafeLinkUrl, placeLink } from './index';
import { swapLinks } from './reorder';

export interface VaultRowsCallbacks {
  getLinks: () => ConfiguredLink[];
  commitLinks: (next: ConfiguredLink[], prev: ConfiguredLink[], message: string) => void;
}

function makeField(id: string, labelText: string, suffix: string, value: string, maxLength: number, type: 'text' | 'url') {
  const wrap = el('div', 'field');
  const inputId = `${id}-${suffix}`;
  const label = Object.assign(el('label', 'field-label', labelText), { htmlFor: inputId });
  const input = Object.assign(el('input'), { id: inputId, type, maxLength, value });
  input.dataset.field = suffix;
  const err = el('p', 'field-error');
  err.setAttribute('role', 'alert');
  wrap.append(label, input, err);
  return { wrap, input, err };
}

function setFieldError(field: ReturnType<typeof makeField>, msg: string): void {
  field.err.textContent = msg;
  if (msg) field.input.setAttribute('aria-invalid', 'true');
  else field.input.removeAttribute('aria-invalid');
}

function syncVaultRow(row: HTMLElement, link: ConfiguredLink, movableIdx: number, movableCount: number): void {
  row.toggleAttribute('data-off', !link.visible);
  const name = row.querySelector<HTMLElement>('.row-name');
  if (name) name.textContent = link.title;
  const handle = row.querySelector<HTMLElement>('.row-handle');
  if (handle) handle.textContent = link.visible ? link.subtitle : 'Hidden';
  row.querySelector<HTMLElement>('.grip')?.setAttribute('aria-label', `Drag ${link.title}`);

  const sw = row.querySelector<HTMLInputElement>('input[role="switch"]');
  if (sw) { sw.checked = link.visible !== false; sw.setAttribute('aria-label', `Show ${link.title}`); }

  for (const [dir, label, disabled] of [
    ['prev', 'earlier', movableIdx <= 0],
    ['next', 'later', movableIdx < 0 || movableIdx >= movableCount - 1],
  ] as const) {
    const btn = row.querySelector<HTMLElement>(`.move[data-dir="${dir}"]`);
    if (!btn) continue;
    btn.setAttribute('aria-label', `Move ${link.title} ${label}`);
    if (disabled) btn.setAttribute('aria-disabled', 'true');
    else btn.removeAttribute('aria-disabled');
  }

  const fields = row.querySelector<HTMLElement>('.edit-fields');
  if (!fields || fields.classList.contains('active')) return;
  for (const [key, val] of [['title', link.title], ['sub', link.subtitle], ['url', link.url]] as const) {
    const input = fields.querySelector<HTMLInputElement>(`input[data-field="${key}"]`);
    if (input) input.value = val;
  }
  for (const r of fields.querySelectorAll<HTMLInputElement>('input[type="radio"]')) r.checked = r.value === link.group;
}

function createVaultRow(link: ConfiguredLink, container: HTMLElement, cb: VaultRowsCallbacks, signal: AbortSignal): HTMLElement {
  const { id } = link;
  const isPsn = id === 'card-playstation';
  const row = el('li', 'vault-row');
  row.dataset.id = id;

  const header = el('div', 'vault-row-header');
  if (!isPsn) {
    const grip = Object.assign(el('button', 'grip'), { type: 'button' as const });
    grip.append(useIcon('i-grip'));
    attachPointerDrag(grip, row, id, {
      root: container,
      itemSelector: '.vault-row:not([data-id="card-playstation"])',
      zoneSelector: '.vault-list[data-drop-zone]',
      signal,
      onDrop: ({ draggedId, targetGroup, targetId, position }) => {
        const prev = cb.getLinks().map((l) => ({ ...l }));
        cb.commitLinks(placeLink(prev, draggedId, targetGroup, targetId, position), prev, 'Order saved');
      },
    });
    header.append(grip);
  }

  const left = el('div', 'vault-row-left');
  left.append(el('span', 'row-name', link.title), el('span', 'row-handle', link.visible ? link.subtitle : 'Hidden'));

  const fieldsId = `edit-${id}`;
  const editBtn = Object.assign(el('button', 'btn btn-plain', 'Edit'), { type: 'button' as const });
  editBtn.setAttribute('aria-expanded', 'false');
  editBtn.setAttribute('aria-controls', fieldsId);

  const swLabel = el('label', 'ios-switch');
  const swInput = Object.assign(el('input'), { type: 'checkbox' });
  swInput.setAttribute('role', 'switch');
  swInput.addEventListener('change', () => {
    const prev = cb.getLinks().map((l) => ({ ...l }));
    const cur = prev.find((l) => l.id === id);
    if (!cur) return;
    const next = prev.map((l) => (l.id === id ? { ...l, visible: swInput.checked } : l));
    cb.commitLinks(next, prev, `${cur.title} ${swInput.checked ? 'shown' : 'hidden'}`);
  }, { signal });
  swLabel.append(swInput, el('span', 'ios-slider'));
  header.append(left, editBtn, swLabel);

  const fields = Object.assign(el('div', 'edit-fields'), { id: fieldsId });
  const titleField = makeField(id, 'Label', 'title', link.title, 60, 'text');
  const subField = makeField(id, 'Handle', 'sub', link.subtitle, 80, 'text');
  const urlField = makeField(id, 'Link (https: or mailto:)', 'url', link.url, 300, 'url');
  fields.append(titleField.wrap, subField.wrap, urlField.wrap);

  if (!isPsn) {
    const groupSet = el('fieldset', 'field');
    groupSet.append(el('legend', 'field-label', 'Group'));
    const choice = el('div', 'choice');
    for (const g of GROUPS) {
      const optLabel = el('label');
      const radio = Object.assign(el('input'), { type: 'radio', name: `group-${id}`, value: g, checked: g === link.group });
      optLabel.append(radio, el('span', '', GROUP_LABELS[g]));
      choice.append(optLabel);
    }
    groupSet.append(choice);

    const moveRow = el('div', 'edit-moves');
    moveRow.append(el('span', '', 'Position'));
    const moves = el('span', 'moves');
    const makeMove = (dir: -1 | 1, sym: string) => {
      const btn = Object.assign(el('button', 'move'), { type: 'button' as const });
      btn.dataset.dir = dir < 0 ? 'prev' : 'next';
      btn.append(useIcon(sym));
      btn.addEventListener('click', () => {
        if (btn.getAttribute('aria-disabled') === 'true') return;
        const prev = cb.getLinks().map((l) => ({ ...l }));
        const cur = prev.find((l) => l.id === id);
        if (!cur) return;
        const movable = prev.filter((l) => l.group === cur.group && l.id !== 'card-playstation');
        const targetId = movable[movable.findIndex((l) => l.id === id) + dir]?.id;
        const fromIdx = prev.findIndex((l) => l.id === id);
        const toIdx = prev.findIndex((l) => l.id === targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        cb.commitLinks(swapLinks(prev, fromIdx, toIdx).map((l, order) => ({ ...l, order })), prev, 'Order saved');
      }, { signal });
      return btn;
    };
    moves.append(makeMove(-1, 'i-prev'), makeMove(1, 'i-next'));
    moveRow.append(moves);
    fields.append(groupSet, moveRow);
  }

  const actions = el('div', 'edit-actions');
  const cancelBtn = Object.assign(el('button', 'btn', 'Cancel'), { type: 'button' as const });
  const saveBtn = Object.assign(el('button', 'btn btn-primary', 'Save link'), { type: 'button' as const });
  const closeFields = () => { fields.classList.remove('active'); editBtn.setAttribute('aria-expanded', 'false'); };

  cancelBtn.addEventListener('click', () => {
    const cur = cb.getLinks().find((l) => l.id === id) ?? link;
    titleField.input.value = cur.title;
    subField.input.value = cur.subtitle;
    urlField.input.value = cur.url;
    for (const r of fields.querySelectorAll<HTMLInputElement>('input[type="radio"]')) r.checked = r.value === cur.group;
    setFieldError(titleField, '');
    setFieldError(urlField, '');
    closeFields();
  }, { signal });

  saveBtn.addEventListener('click', () => {
    const nextTitle = titleField.input.value.trim();
    const nextUrl = urlField.input.value.trim();
    const titleErr = isCleanTitle(nextTitle) ? '' : 'Enter a label (1–60 characters, no < or >).';
    const urlErr = isSafeLinkUrl(nextUrl) ? '' : 'URL must start with https:// or mailto:';
    setFieldError(titleField, titleErr);
    setFieldError(urlField, urlErr);
    if (titleErr || urlErr) return;

    const checked = fields.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value as LinkGroup | undefined;
    const prev = cb.getLinks().map((l) => ({ ...l }));
    const next = prev.map((l) => (l.id === id
      ? { ...l, title: nextTitle, subtitle: subField.input.value.trim(), url: nextUrl, group: isPsn ? 'play' : (checked ?? l.group) }
      : l));
    closeFields();
    cb.commitLinks(next, prev, `${nextTitle} saved`);
  }, { signal });

  editBtn.addEventListener('click', () => editBtn.setAttribute('aria-expanded', String(fields.classList.toggle('active'))), { signal });
  actions.append(cancelBtn, saveBtn);
  fields.append(actions);
  row.append(header, fields);
  return row;
}

export function renderVaultRows(container: HTMLElement, cb: VaultRowsCallbacks, signal: AbortSignal): void {
  const activeEl = typeof document !== 'undefined' && document.activeElement && container.contains(document.activeElement)
    ? (document.activeElement as HTMLElement)
    : null;
  const scroller = container.closest?.<HTMLElement>('#adminVault') ?? container.parentElement;
  const prevScrollTop = scroller ? scroller.scrollTop : 0;
  const prevContainerTop = container.scrollTop;

  const existingLists = new Map(
    Array.from(container.querySelectorAll<HTMLElement>('.vault-list[data-group]')).map((n) => [n.dataset.group ?? '', n]),
  );
  const existingRows = new Map(
    Array.from(container.querySelectorAll<HTMLElement>('.vault-row[data-id]')).map((n) => [n.dataset.id ?? '', n]),
  );

  const links = cb.getLinks();
  for (const group of GROUPS) {
    let list = existingLists.get(group);
    if (!list) {
      const set = el('div', 'vault-set');
      set.append(el('h4', '', GROUP_LABELS[group]));
      list = el('ul', 'vault-list');
      list.dataset.dropZone = '';
      list.dataset.group = group;
      set.append(list);
      container.append(set);
    }

    const groupLinks = links.filter((l) => l.group === group);
    const movable = groupLinks.filter((l) => l.id !== 'card-playstation');
    for (let i = 0; i < groupLinks.length; i += 1) {
      const link = groupLinks[i];
      const row = existingRows.get(link.id) ?? createVaultRow(link, container, cb, signal);
      existingRows.delete(link.id);
      syncVaultRow(row, link, movable.findIndex((l) => l.id === link.id), movable.length);
      if ((list.children[i] ?? null) !== row) list.insertBefore(row, list.children[i] ?? null);
    }
  }

  for (const stale of existingRows.values()) stale.remove();
  if (activeEl && container.contains(activeEl) && document.activeElement !== activeEl) activeEl.focus({ preventScroll: true });
  if (scroller && scroller.scrollTop !== prevScrollTop) scroller.scrollTop = prevScrollTop;
  if (container.scrollTop !== prevContainerTop) container.scrollTop = prevContainerTop;
}
