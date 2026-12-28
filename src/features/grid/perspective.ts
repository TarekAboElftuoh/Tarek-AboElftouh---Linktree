// One fixed eye, one wall: computes --t, --r, --b, --l in px on every visible .room, and
// where the eye stands in front of it. Nothing here follows the pointer or the scroll.

// depth: the share of its distance from the eye that a face takes up.
// distance: from the eye to the wall, in px.
const WIDE = { depth: 0.08, distance: 1000 };
const NARROW = { depth: 0.112, distance: 560 };
// Under 360px the words need the width more than the walls do.
const SMALL = { ...NARROW, depth: 0.09 };
// Low rows far from the eye would otherwise be half floor on a phone.
const DEEPEST_FLOOR = 24;

const wideQuery = () => window.matchMedia('(min-width: 1200px)');

function box(node: HTMLElement) {
  return {
    top: node.offsetTop,
    left: node.offsetLeft,
    width: node.offsetWidth,
    height: node.offsetHeight,
  };
}

export function measure(wall: HTMLElement | null = document.getElementById('wall')): void {
  if (!wall) return;
  const isWide = wideQuery().matches;
  const whole = { top: 0, left: 0, width: wall.offsetWidth, height: wall.offsetHeight };
  if (!whole.width) return;
  const { depth, distance } = isWide ? WIDE : window.innerWidth < 360 ? SMALL : NARROW;
  // A face thinner than 3px is only a scratch: the eye steps onto its edge and it is gone.
  const blunt = (eye: number, from: number, to: number): number => {
    if (eye > from && (eye - from) * depth < 3) return from;
    return eye < to && (to - eye) * depth < 3 ? to : eye;
  };
  wall.style.setProperty('--face', String(depth));
  wall.style.setProperty('--distance', `${distance}px`);

  const cuts: Array<[HTMLElement, Record<string, number>, Record<string, string>]> = [];
  for (const cluster of wall.querySelectorAll<HTMLElement>('.cluster:not([hidden])')) {
    const frame = isWide ? whole : box(cluster);
    const annex = cluster.querySelector<HTMLElement>('.room[data-slot="annex"]:not([hidden])');
    const spotify = cluster.querySelector<HTMLElement>('#room-spotify:not([hidden])');
    if (annex && spotify && !isWide && annex.offsetTop > spotify.offsetTop) {
      frame.height -= annex.offsetHeight + 10;
    }
    const sharedY = frame.top + frame.height * 0.46;
    for (const room of cluster.querySelectorAll<HTMLElement>('.rooms > .room:not([hidden])')) {
      const b = box(room);
      const lowest = isWide ? -Infinity : b.top + b.height - DEEPEST_FLOOR / depth;
      const eyeY = blunt(Math.max(sharedY, lowest), b.top, b.top + b.height);
      const eyeX = blunt(whole.width / 2, b.left, b.left + b.width);
      // 0 in the middle of the wall, 1 at its ends: the opening settles from the middle out.
      const away = Math.abs(b.left + b.width / 2 - whole.width / 2) / (whole.width / 2);
      cuts.push([room, {
        '--t': eyeY - b.top,
        '--r': b.left + b.width - eyeX,
        '--b': b.top + b.height - eyeY,
        '--l': eyeX - b.left,
      }, {
        '--eye': `${eyeX - b.left}px ${eyeY - b.top}px`,
        '--away': away.toFixed(2),
      }]);
    }
  }

  for (const [room, faces, place] of cuts) {
    for (const [name, distance] of Object.entries(faces)) {
      const face = Math.round(distance * depth);
      room.style.setProperty(name, `${face < 3 ? 0 : face}px`);
    }
    for (const [name, value] of Object.entries(place)) room.style.setProperty(name, value);
  }
}

export function createPerspectiveObserver(wall: HTMLElement) {
  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => measure(wall))
    : null;
  observer?.observe(wall);

  function observeRooms(): void {
    if (!observer) {
      measure(wall);
      return;
    }
    observer.disconnect();
    observer.observe(wall);
    for (const room of wall.querySelectorAll<HTMLElement>('.rooms > .room')) {
      observer.observe(room);
    }
    measure(wall);
  }

  return { observeRooms, disconnect: () => observer?.disconnect() };
}
