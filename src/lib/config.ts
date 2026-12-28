import { sanitizeUrl } from './dom';
import type { ConfiguredLink, LinkGroup, LinkItem, SpotifyMode } from './types';

function isGroup(value: unknown): value is LinkGroup {
  return value === 'message' || value === 'follow' || value === 'play';
}

function defaultGroup(link: LinkItem): LinkGroup {
  if (isGroup(link.group)) return link.group;
  if (['card-whatsapp', 'card-telegram', 'card-gmail'].includes(link.id)) return 'message';
  if (['card-discord', 'card-steam', 'card-playstation'].includes(link.id)) return 'play';
  return 'follow';
}

function isOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string' || /[<>\p{Cc}]/u.test(value)) return null;
  const title = value.trim();
  return title && title.length <= 60 ? title : null;
}

export function normalizeLinks(base: readonly LinkItem[], overlay?: unknown): ConfiguredLink[] {
  const remaining = new Map(base.map((link) => [link.id, link]));
  const links: ConfiguredLink[] = [];
  if (Array.isArray(overlay)) {
    for (const item of overlay) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const link = remaining.get(item.id);
      if (!link) continue;
      const url = typeof item.url === 'string' && item.url.length <= 300 ? sanitizeUrl(item.url) : null;
      links.push({
        ...link,
        title: cleanTitle(item.title) ?? link.title,
        url: url ?? link.url,
        subtitle: typeof item.subtitle === 'string' && item.subtitle.length <= 80 ? item.subtitle : link.subtitle,
        visible: typeof item.visible === 'boolean' ? item.visible : link.visible !== false,
        group: isGroup(item.group) ? item.group : defaultGroup(link),
        order: isOrder(item.order) ? item.order : links.length,
      });
      remaining.delete(link.id);
    }
  }
  for (const link of remaining.values()) {
    links.push({
      ...link,
      visible: link.visible !== false,
      group: defaultGroup(link),
      order: isOrder(link.order) ? link.order : links.length,
    });
  }
  return links.sort((a, b) => a.order - b.order).map((link, order) => ({ ...link, order }));
}

export function resolveSpotifyMode(mode: unknown, legacyEnabled?: unknown): SpotifyMode {
  if (mode === 'auto' || mode === 'always' || mode === 'compact' || mode === 'hidden') return mode;
  return legacyEnabled === false ? 'hidden' : 'auto';
}
