// Edge auto-scroll and composited FLIP landing animation for pointer drag-and-drop.

export interface FlipRect {
  left: number;
  top: number;
}

export interface EdgeAutoScroll {
  update: (clientY: number) => void;
  stop: () => void;
}

const DEFAULT_EDGE_PX = 56;
const DEFAULT_MAX_STEP = 14;
const FLIP_DURATION_MS = 180;
const FLIP_EASING = 'cubic-bezier(0.2, 0, 0, 1)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function computeEdgeScrollDelta(
  clientY: number,
  top: number,
  bottom: number,
  edgePx = DEFAULT_EDGE_PX,
  maxStep = DEFAULT_MAX_STEP,
): number {
  const span = bottom - top;
  if (span <= 0) return 0;
  const zone = Math.min(edgePx, span / 3);
  if (zone <= 0) return 0;

  const distTop = clientY - top;
  if (distTop < zone) {
    const ratio = Math.min(1, Math.max(0, (zone - distTop) / zone));
    return ratio > 0 ? -Math.max(1, Math.round(ratio * maxStep)) : 0;
  }

  const distBottom = bottom - clientY;
  if (distBottom < zone) {
    const ratio = Math.min(1, Math.max(0, (zone - distBottom) / zone));
    return ratio > 0 ? Math.max(1, Math.round(ratio * maxStep)) : 0;
  }

  return 0;
}

function findScrollContainer(root: HTMLElement): HTMLElement | null {
  if (typeof getComputedStyle !== 'function') return null;
  let node: HTMLElement | null = root;
  while (node && node !== document.body && node !== document.documentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export function createEdgeAutoScroll(
  root: HTMLElement,
  onScroll: (deltaY: number) => void,
  edgePx = DEFAULT_EDGE_PX,
  maxStep = DEFAULT_MAX_STEP,
): EdgeAutoScroll {
  let rafId: number | null = null;
  let lastY = 0;

  const stop = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
  };

  const getBounds = (scroller: HTMLElement | null): [number, number] => {
    if (scroller && typeof scroller.getBoundingClientRect === 'function') {
      const rect = scroller.getBoundingClientRect();
      return [rect.top, rect.bottom];
    }
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    return [0, vh];
  };

  const step = () => {
    rafId = null;
    if (prefersReducedMotion()) return;
    const scroller = findScrollContainer(root);
    const [top, bottom] = getBounds(scroller);
    const delta = computeEdgeScrollDelta(lastY, top, bottom, edgePx, maxStep);
    if (delta === 0) return;

    let actualDelta = 0;
    if (scroller) {
      const before = scroller.scrollTop;
      scroller.scrollTop = before + delta;
      actualDelta = scroller.scrollTop - before;
    } else if (typeof window !== 'undefined' && typeof window.scrollBy === 'function') {
      const before = window.scrollY;
      window.scrollBy(0, delta);
      actualDelta = window.scrollY - before;
    }

    if (actualDelta !== 0) {
      onScroll(actualDelta);
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(step);
      }
    }
  };

  const update = (clientY: number) => {
    lastY = clientY;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      stop();
      return;
    }
    const scroller = findScrollContainer(root);
    const [top, bottom] = getBounds(scroller);
    if (computeEdgeScrollDelta(clientY, top, bottom, edgePx, maxStep) === 0) {
      stop();
      return;
    }
    if (rafId === null) rafId = requestAnimationFrame(step);
  };

  return { update, stop };
}

export function captureFlipRects(root: HTMLElement, selector: string): Map<string, FlipRect> | null {
  if (prefersReducedMotion() || typeof root.querySelectorAll !== 'function') return null;
  const rects = new Map<string, FlipRect>();
  for (const node of root.querySelectorAll<HTMLElement>(selector)) {
    const id = node.dataset?.id;
    if (!id || node.hidden) continue;
    const rect = node.getBoundingClientRect();
    rects.set(id, { left: rect.left ?? 0, top: rect.top ?? 0 });
  }
  return rects;
}

export function animateFlip(
  root: HTMLElement,
  selector: string,
  firstRects: Map<string, FlipRect> | null,
): void {
  if (!firstRects || firstRects.size === 0 || prefersReducedMotion()) return;
  if (typeof root.querySelectorAll !== 'function') return;

  for (const node of root.querySelectorAll<HTMLElement>(selector)) {
    const id = node.dataset?.id;
    if (!id || node.hidden) continue;
    const first = firstRects.get(id);
    if (!first || typeof node.animate !== 'function') continue;

    const last = node.getBoundingClientRect();
    const dx = first.left - (last.left ?? 0);
    const dy = first.top - (last.top ?? 0);
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

    node.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: FLIP_DURATION_MS, easing: FLIP_EASING },
    );
  }
}
