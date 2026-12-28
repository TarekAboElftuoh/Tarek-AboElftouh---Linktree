// Pointer-event drag-and-drop on .grip using setPointerCapture (works on mouse and touch).

import type { LinkGroup } from '../../lib/types';
import { animateFlip, captureFlipRects, createEdgeAutoScroll } from './flip';

export interface DragDropResult {
  draggedId: string;
  targetGroup: LinkGroup;
  targetId: string | null;
  position: 'before' | 'after';
}

export interface PointerDragOptions {
  root: HTMLElement;
  itemSelector: string;
  zoneSelector: string;
  signal: AbortSignal;
  onDrop: (result: DragDropResult) => void;
}

export function attachPointerDrag(
  grip: HTMLElement,
  item: HTMLElement,
  id: string,
  opts: PointerDragOptions,
): void {
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let scrollOffsetY = 0;
  let offsetY = 0;
  let lifted = false;
  let currentZone: HTMLElement | null = null;
  let currentTarget: HTMLElement | null = null;
  let currentPos: 'before' | 'after' = 'before';
  let escapeAc: AbortController | null = null;

  const clearHints = () => {
    if (currentZone) delete currentZone.dataset.over;
    if (currentTarget) delete currentTarget.dataset.drop;
    currentZone = null;
    currentTarget = null;
  };

  const applyTransform = () => {
    const dx = lastX - startX;
    const dy = (lastY - startY) + scrollOffsetY;
    offsetY = dy;
    item.style.setProperty('transform', `translate3d(${dx}px, ${dy}px, 0)`);
  };

  const autoScroll = createEdgeAutoScroll(opts.root, (deltaY) => {
    if (!lifted) return;
    scrollOffsetY += deltaY;
    applyTransform();
    locate(lastX, lastY);
  });

  const cleanup = () => {
    autoScroll.stop();
    escapeAc?.abort();
    escapeAc = null;
    opts.signal.removeEventListener('abort', cleanup);
    clearHints();
    if (lifted) {
      delete item.dataset.lifted;
      item.style.removeProperty('transform');
      delete document.documentElement.dataset.dragging;
      lifted = false;
    }
    scrollOffsetY = 0;
    offsetY = 0;
    const capturedId = pointerId;
    pointerId = null;
    if (capturedId !== null && grip.hasPointerCapture(capturedId)) grip.releasePointerCapture(capturedId);
  };

  const itemsIn = (zone: HTMLElement) => Array.from(zone.querySelectorAll<HTMLElement>(opts.itemSelector))
    .filter((row) => row.dataset.id && !row.hidden);

  const locate = (clientX: number, clientY: number) => {
    clearHints();
    const hit = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const zone = hit?.closest<HTMLElement>(opts.zoneSelector) ?? null;
    if (!zone || !opts.root.contains(zone)) return;
    currentZone = zone;
    zone.dataset.over = '';

    let nearestDistance = Infinity;
    let listBottom = -Infinity;
    for (const row of itemsIn(zone)) {
      const rect = row.getBoundingClientRect();
      // The lifted row still occupies its original slot in the list.
      const top = rect.top - (row === item ? offsetY : 0);
      const bottom = top + rect.height;
      listBottom = Math.max(listBottom, bottom);
      const distance = Math.max(top - clientY, clientY - bottom, 0);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        currentTarget = row;
        currentPos = clientY < top + rect.height / 2 ? 'before' : 'after';
      }
    }
    if (clientY > listBottom) currentTarget = null;
    if (currentTarget && currentTarget !== item) currentTarget.dataset.drop = currentPos;
  };

  const unchanged = (zone: HTMLElement, target: HTMLElement | null, position: DragDropResult['position']) => {
    if (zone !== item.closest(opts.zoneSelector)) return false;
    if (target === item) return true;
    const rows = itemsIn(zone);
    const from = rows.indexOf(item);
    const insertion = target ? rows.indexOf(target) + Number(position === 'after') : rows.length;
    return insertion === from || insertion === from + 1;
  };

  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointerId !== null) return;
    e.preventDefault();
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    lastX = e.clientX;
    lastY = e.clientY;
    scrollOffsetY = 0;
    offsetY = 0;
    grip.setPointerCapture(pointerId);
    opts.signal.addEventListener('abort', cleanup, { once: true });

    escapeAc = new AbortController();
    document.addEventListener('keydown', (ke) => {
      if (ke.key === 'Escape') {
        ke.preventDefault();
        ke.stopPropagation();
        cleanup();
      }
    }, { signal: escapeAc.signal, capture: true });
  }, { signal: opts.signal });

  grip.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!lifted) {
      if (Math.hypot(dx, dy) < 6 || document.documentElement.hasAttribute('data-dragging')) return;
      lifted = true;
      document.documentElement.dataset.dragging = '';
      item.dataset.lifted = '';
    }
    lastX = e.clientX;
    lastY = e.clientY;
    applyTransform();
    locate(e.clientX, e.clientY);
    autoScroll.update(e.clientY);
  }, { signal: opts.signal });

  grip.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointerId) return;
    if (lifted) locate(e.clientX, e.clientY);
    const zone = currentZone;
    const target = currentTarget;
    const position = target ? currentPos : 'after';
    const group = zone?.dataset.group as LinkGroup | undefined;
    const changed = zone && group && !unchanged(zone, target, position);
    const firstRects = changed ? captureFlipRects(opts.root, opts.itemSelector) : null;
    cleanup();
    if (!group || !changed) return;
    opts.onDrop({
      draggedId: id,
      targetGroup: group,
      targetId: target?.dataset.id ?? null,
      position,
    });
    animateFlip(opts.root, opts.itemSelector, firstRects);
  }, { signal: opts.signal });

  const onCaptureEnd = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    cleanup();
  };
  grip.addEventListener('pointercancel', onCaptureEnd, { signal: opts.signal });
  grip.addEventListener('lostpointercapture', onCaptureEnd, { signal: opts.signal });
}
