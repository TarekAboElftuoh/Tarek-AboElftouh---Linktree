const svgNamespace = 'http://www.w3.org/2000/svg';

const symbolByLinkId: ReadonlyMap<string, string> = new Map([
  ['card-whatsapp', 'i-whatsapp'],
  ['card-telegram', 'i-telegram'],
  ['card-gmail', 'i-email'],
  ['card-instagram', 'i-instagram'],
  ['card-tiktok', 'i-tiktok'],
  ['card-facebook', 'i-facebook'],
  ['card-discord', 'i-discord'],
  ['card-steam', 'i-steam'],
  ['card-playstation', 'i-playstation'],
  ['spotify', 'i-spotify'],
]);

export function linkSymbolId(id: string): string {
  return symbolByLinkId.get(id) ?? 'i-link';
}

export function useIcon(symbolId: string, className = ''): SVGSVGElement {
  const svg = document.createElementNS(svgNamespace, 'svg');
  if (className) svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(svgNamespace, 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.append(use);
  return svg;
}

export function setUseIcon(svg: SVGSVGElement | null, symbolId: string): void {
  svg?.querySelector('use')?.setAttribute('href', `#${symbolId}`);
}
