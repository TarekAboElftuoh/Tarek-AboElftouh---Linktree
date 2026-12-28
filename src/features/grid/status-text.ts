// Live status words: new text is in place at once and fades up, so nothing waits on motion.

import { prefersCalm } from './spotify-view';

/** Every status stays blank until its service answers. The answer then appears without a fade. */
export const CHECKING = '';

/** Restarts the CSS fade on text that has just changed. A hidden element has nothing to run. */
export function fadeIn(text: HTMLElement): void {
  if (prefersCalm()) return;
  text.dataset.fresh = '';
  void text.offsetWidth; // Commits the faded start, so removing it plays the transition.
  delete text.dataset.fresh;
}
