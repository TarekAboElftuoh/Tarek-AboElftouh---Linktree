import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import baseLinks from '../../data/links.json';
import { normalizeLinks, resolveSpotifyMode } from '../../src/lib/config';

const require = createRequire(import.meta.url);
const { parseVaultUpdate } = require('../../api/_lib/validation.js');
const items = () => baseLinks.map(({ id, subtitle, url, visible }) => ({ id, subtitle, url, visible }));

describe('link layout settings', () => {
  it('normalizes bundled links and legacy array order consistently', () => {
    const legacy = items().reverse();
    const result = normalizeLinks(baseLinks, legacy);
    expect(result).toEqual(parseVaultUpdate({ links: legacy }, baseLinks).value.links);
    expect(result[0]).toMatchObject({ id: 'card-gmail', group: 'message', order: 0, visible: true });
    expect(result.find(({ id }) => id === 'card-discord')?.group).toBe('play');
    expect(result.find(({ id }) => id === 'card-instagram')?.group).toBe('follow');
    expect(normalizeLinks(baseLinks)[0]).toMatchObject({ id: 'card-whatsapp', group: 'message', order: 0 });
  });

  it('preserves hidden links and group moves while normalizing tied and sparse ranks', () => {
    const overlay = items().map((link, order) => ({ ...link, order: order + 200 }));
    Object.assign(overlay[0], { group: 'play', order: 20, visible: false });
    Object.assign(overlay[2], { order: 20 });
    const links = normalizeLinks(baseLinks, overlay);
    expect(links).toEqual(parseVaultUpdate({ links: overlay }, baseLinks).value.links);
    expect(links.slice(0, 2)).toMatchObject([
      { id: 'card-whatsapp', group: 'play', order: 0, visible: false },
      { id: 'card-facebook', group: 'follow', order: 1, visible: true },
    ]);
  });

  it('rejects invalid writes and falls back to trusted fields on client reads', () => {
    for (const invalid of [{ group: 'unknown' }, { order: -1 }, { order: 1.5 }, { order: Infinity }, { visible: 0 }]) {
      const overlay = items();
      Object.assign(overlay[0], invalid);
      expect(parseVaultUpdate({ links: overlay }, baseLinks).status).toBe(400);
      expect(normalizeLinks(baseLinks, overlay)[0]).toMatchObject({ group: 'message', visible: true, order: 0 });
    }
    const [first] = items();
    const overlay = [{ ...first, url: 'javascript:alert(1)' }, first, { id: 'unknown' }];
    const links = normalizeLinks(baseLinks, overlay);
    expect(links).toHaveLength(baseLinks.length);
    expect(links[0]).toMatchObject({ title: baseLinks[0].title, url: first.url });
  });

  it('trims titles and accepts the length boundary', () => {
    const title = 'a'.repeat(60);
    const overlay = items();
    Object.assign(overlay[0], { title: `  ${title}  ` });
    const { value } = parseVaultUpdate({ links: overlay }, baseLinks);
    expect(value.links[0].title).toBe(title);
    expect(normalizeLinks(baseLinks, overlay)).toEqual(value.links);
  });

  it.each([null, 42, '   ', '<b>Label</b>', 'Label\u0000', 'Label\u0085', 'a'.repeat(61)])(
    'rejects invalid title %j on writes and uses the bundled title on client reads',
    (title) => {
      const overlay = items();
      Object.assign(overlay[0], { title });
      expect(parseVaultUpdate({ links: overlay }, baseLinks).status).toBe(400);
      expect(normalizeLinks(baseLinks, overlay)[0].title).toBe(baseLinks[0].title);
    },
  );
});

describe('Spotify settings', () => {
  it.each(['auto', 'always', 'compact', 'hidden'])('accepts %s', (spotifyMode) => {
    expect(parseVaultUpdate({ spotifyMode }, baseLinks).value).toEqual({ spotifyMode });
    expect(resolveSpotifyMode(spotifyMode)).toBe(spotifyMode);
  });

  it.each(['', 'AUTO', 'disabled', true, null])('rejects invalid API mode %j', (spotifyMode) => {
    expect(parseVaultUpdate({ spotifyMode }, baseLinks).status).toBe(400);
    expect(resolveSpotifyMode(spotifyMode, false)).toBe('hidden');
  });

  it('supports the legacy boolean and rejects conflicting settings', () => {
    expect(resolveSpotifyMode(undefined, true)).toBe('auto');
    expect(parseVaultUpdate({ spotifyEnabled: false }, baseLinks).value).toEqual({ spotifyMode: 'hidden' });
    expect(parseVaultUpdate({ spotifyMode: 'always', spotifyEnabled: false }, baseLinks).status).toBe(400);
  });
});
