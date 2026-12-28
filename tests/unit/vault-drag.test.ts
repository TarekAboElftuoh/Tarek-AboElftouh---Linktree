import { afterEach, expect, it, vi } from 'vitest';
import { attachPointerDrag, type DragDropResult } from '../../src/features/vault/drag';
import { animateFlip, captureFlipRects, computeEdgeScrollDelta, createEdgeAutoScroll } from '../../src/features/vault/flip';

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  let offsetY = 0;
  const dataset = {};
  const root = { contains: () => true };
  const message = {
    dataset: { group: 'message' },
    closest: () => message,
    querySelectorAll: () => messageRows,
  };
  const follow = {
    dataset: { group: 'follow' },
    closest: () => follow,
    querySelectorAll: () => followRows,
  };
  const row = (id: string, top: number) => ({
    dataset: { id },
    getBoundingClientRect: () => ({ top, height: 100 }),
  });
  const item = {
    ...row('a', 0),
    closest: () => message,
    getBoundingClientRect: () => ({ top: offsetY, height: 100 }),
    style: {
      setProperty: (_name: string, transform: string) => { offsetY = Number(/, (-?\d+)px,/.exec(transform)?.[1]); },
      removeProperty: () => { offsetY = 0; },
    },
  };
  const messageRows = [item, row('b', 120), row('c', 240)];
  const followRows = [row('d', 0), row('e', 120), row('f', 240)];
  const grip = Object.assign(new EventTarget(), {
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    hasPointerCapture: () => true,
  });
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: {
      dataset,
      hasAttribute: (name: string) => name === 'data-dragging' && 'dragging' in dataset,
    },
    elementFromPoint: (x: number) => x < 100 ? message : follow,
  }));
  const drops: DragDropResult[] = [];
  attachPointerDrag(grip as unknown as HTMLElement, item as unknown as HTMLElement, 'a', {
    root: root as unknown as HTMLElement,
    itemSelector: '.row',
    zoneSelector: '.list',
    signal: new AbortController().signal,
    onDrop: (drop) => drops.push(drop),
  });
  const pointer = (type: string, clientX: number, clientY: number) => {
    grip.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX, clientY }));
  };
  pointer('pointerdown', 98, 50);
  return { pointer, drops, dataset };
}

it('ignores a 3px wiggle into another group and starts at exactly 6px', () => {
  const wiggle = setup();
  wiggle.pointer('pointermove', 101, 50);
  expect(wiggle.dataset).not.toHaveProperty('dragging');
  wiggle.pointer('pointerup', 101, 50);
  expect(wiggle.drops).toEqual([]);

  const drag = setup();
  drag.pointer('pointermove', 104, 50);
  expect(drag.dataset).toHaveProperty('dragging');
  drag.pointer('pointerup', 104, 50);
  expect(drag.drops).toEqual([{ draggedId: 'a', targetGroup: 'follow', targetId: 'd', position: 'after' }]);
});

it.each([
  [104, 'd', 'after'],
  [116, 'e', 'before'],
  [360, null, 'after'],
])('resolves drop at y=%i to %s %s', (y, targetId, position) => {
  const { pointer, drops } = setup();
  pointer('pointermove', 150, 50);
  pointer('pointerup', 150, y);
  expect(drops).toEqual([{ draggedId: 'a', targetGroup: 'follow', targetId, position }]);
});

it.each([75, 105, 130])('skips a drop at y=%i that would keep the original position', (y) => {
  const { pointer, drops } = setup();
  pointer('pointermove', 90, y);
  pointer('pointerup', 90, y);
  expect(drops).toEqual([]);
});

it('computes edge auto-scroll deltas for top, middle, bottom, and degenerate bounds', () => {
  expect(computeEdgeScrollDelta(10, 0, 600)).toBeLessThan(0);
  expect(computeEdgeScrollDelta(300, 0, 600)).toBe(0);
  expect(computeEdgeScrollDelta(590, 0, 600)).toBeGreaterThan(0);
  expect(computeEdgeScrollDelta(10, 100, 100)).toBe(0);
});

it('auto-scrolls near viewport edge via rAF and stops when leaving edge, cancelled, or reduced motion', () => {
  let reduced = false;
  let scrollY = 100;
  const queued = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.stubGlobal('window', {
    innerHeight: 600,
    get scrollY() { return scrollY; },
    scrollBy: (_x: number, dy: number) => { scrollY = Math.max(0, scrollY + dy); },
    matchMedia: () => ({ matches: reduced }),
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++;
    queued.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { queued.delete(id); });

  const deltas: number[] = [];
  const root = { parentElement: null } as unknown as HTMLElement;
  const auto = createEdgeAutoScroll(root, (dy) => deltas.push(dy));

  auto.update(590);
  expect(queued.size).toBe(1);
  const firstCb = Array.from(queued.values())[0];
  queued.clear();
  firstCb(16);
  expect(deltas.length).toBe(1);
  expect(deltas[0]).toBeGreaterThan(0);
  expect(queued.size).toBe(1);

  // Leaving edge zone cancels pending rAF.
  auto.update(300);
  expect(queued.size).toBe(0);

  // Reduced motion prevents scheduling and cancels active scroll.
  auto.update(590);
  expect(queued.size).toBe(1);
  reduced = true;
  auto.update(590);
  expect(queued.size).toBe(0);

  // Explicit stop cancels pending rAF.
  reduced = false;
  auto.update(10);
  expect(queued.size).toBe(1);
  auto.stop();
  expect(queued.size).toBe(0);
});

it('runs 180ms transform FLIP on moved items and skips unmoved or reduced-motion', () => {
  let reduced = false;
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) });

  let posA = { left: 0, top: 0 };
  let posB = { left: 0, top: 100 };
  const animA = vi.fn();
  const animB = vi.fn();
  const nodeA = { dataset: { id: 'a' }, hidden: false, getBoundingClientRect: () => posA, animate: animA };
  const nodeB = { dataset: { id: 'b' }, hidden: false, getBoundingClientRect: () => posB, animate: animB };
  const root = { querySelectorAll: () => [nodeA, nodeB] } as unknown as HTMLElement;

  const first = captureFlipRects(root, '.row');
  posA = { left: 0, top: 100 };
  animateFlip(root, '.row', first);

  expect(animA).toHaveBeenCalledTimes(1);
  expect(animA).toHaveBeenCalledWith(
    [{ transform: 'translate3d(0px, -100px, 0)' }, { transform: 'translate3d(0, 0, 0)' }],
    { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
  );
  expect(animB).not.toHaveBeenCalled();

  // Reduced motion skips capture and animation.
  reduced = true;
  expect(captureFlipRects(root, '.row')).toBeNull();
  animateFlip(root, '.row', first);
  expect(animA).toHaveBeenCalledTimes(1);
});
