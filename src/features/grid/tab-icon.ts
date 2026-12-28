// The browser tab wears the same doorway as the header, following Discord and Steam.
// The page itself links the lit icon, for search engines and for visitors without scripts.

const LIT = '/favicon.svg';
const STONE = '/favicon-offline.svg';

export function paintTabIcon(tier: number): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const href = tier > 0 ? LIT : STONE;
  // Presence updates often, and every write makes the browser fetch the icon again.
  if (link && link.getAttribute('href') !== href) link.setAttribute('href', href);
}
