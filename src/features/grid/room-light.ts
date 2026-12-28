// Every light on the wall: how bright each room is, how it comes up and dies away, and the
// one beam that the brightest playing room casts.

import { prefersCalm } from './spotify-view';

// First light: the rooms lit by the first live answer of a visit come up one after another.
const DAWN_MS = 1200;
const DAWN_STEP_MS = 170;
const WAKE_MS = 480;

// A single beam, so the wall never fills with light. The first of these that plays casts it.
const BEAM_ORDER = ['room-steam', 'room-playstation', 'room-discord'];

export type RoomLight = readonly [room: HTMLElement | null, level: number];

export function beamRoom(shown: ReadonlyMap<string, number>): string | null {
  return BEAM_ORDER.find((id) => shown.get(id) === 3) ?? null;
}

export function createRoomLight(refresh: () => void) {
  // Keyed by room id, because hydration replaces every room, often in mid-sequence.
  const litAt = new Map<string, number>();
  let dawn: number | null = null;
  let nextWake = 0;

  function wake(id: string, level: number): number {
    if (!level) litAt.delete(id);
    if (!level) return 0;
    const now = performance.now();
    let at = litAt.get(id);
    if (at === undefined) {
      at = now;
      if (dawn !== null && now - dawn < DAWN_MS && !prefersCalm()) {
        at = Math.max(now, nextWake);
        nextWake = at + DAWN_STEP_MS;
      }
      litAt.set(id, at);
    }
    if (at <= now) return level;
    window.setTimeout(refresh, at - now + 1);
    return 0;
  }

  // data-level is how bright a room is; data-lit keeps its last color while the light fades.
  function light(room: HTMLElement, wanted: number): number {
    const level = wake(room.id, room.hidden ? 0 : wanted);
    const was = room.dataset.level;
    if (was === String(level)) return level;
    const lamp = room.querySelector<HTMLElement>('.cut-light:not(.cut-fading)');
    if (level && Number(was) && lamp) {
      // From one lit level to another, the old light fades out over the new one.
      room.querySelector('.cut-fading')?.remove();
      const old = lamp.cloneNode() as HTMLElement;
      old.classList.add('cut-fading');
      old.dataset.lit = was;
      old.addEventListener('animationend', () => old.remove(), { once: true });
      lamp.after(old);
    }
    room.dataset.level = String(level);
    if (level) room.dataset.lit = String(level);
    const age = performance.now() - (litAt.get(room.id) ?? -WAKE_MS);
    room.toggleAttribute('data-waking', level > 0 && age < WAKE_MS);
    room.style.setProperty('--age', `${-Math.round(age)}ms`);
    return level;
  }

  /** Lights the rooms in page order and returns the brightest level on show. */
  function shine(lights: readonly RoomLight[], answered: boolean): number {
    if (dawn === null && answered) dawn = performance.now();
    const lit = lights.filter((entry): entry is [HTMLElement, number] => entry[0] !== null);
    lit.sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const shown = new Map(lit.map(([room, level]) => [room.id, light(room, level)]));
    const source = beamRoom(shown);
    for (const [room] of lit) room.toggleAttribute('data-beam', room.id === source);
    return Math.max(0, ...shown.values());
  }

  return { shine };
}
