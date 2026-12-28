import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { isNonSteam } = require('../../api/_lib/steam-filter.js');
const links: Record<string, unknown>[] = require('../../data/links.json');

describe('steam-filter', () => {
  it.each(['VALORANT', 'osu!', 'Code', '  visual studio CODE ', 'Minecraft®', 'PlayStation 5'])(
    'hides %j',
    (name) => expect(isNonSteam(name)).toBe(true)
  );

  // Whole-name matching: a blocked word inside a title must not hide it.
  it.each(['Code Vein', 'Counter-Strike 2', 'Cursor Quest', 'Vimana', '', null, undefined])(
    'keeps %j',
    (name) => expect(isNonSteam(name)).toBe(false)
  );
});

describe('data/links.json', () => {
  const required = [
    'whatsapp', 'instagram', 'facebook', 'tiktok', 'telegram',
    'discord', 'steam', 'playstation', 'gmail'
  ].map((name) => `card-${name}`);

  it('has every required id exactly once', () => {
    const ids = links.map((link) => link.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(required));
  });

  it('gives every link a title, subtitle and visible flag', () => {
    for (const link of links) {
      expect(typeof link.title).toBe('string');
      expect(typeof link.subtitle).toBe('string');
      expect(typeof link.visible).toBe('boolean');
    }
  });

  it('uses only https: or mailto: URLs', () => {
    for (const link of links) {
      expect(['https:', 'mailto:']).toContain(new URL(String(link.url)).protocol);
    }
  });

  it('publishes no phone number', () => {
    // 10 to 15 digits, optionally spaced. Discord and Steam IDs are longer.
    const phone = /(?<!\d)\+?\d(?:[ .()-]?\d){9,14}(?![ .()-]?\d)/;
    for (const value of links.flatMap((link) => Object.values(link))) {
      expect(String(value)).not.toMatch(phone);
      expect(String(value)).not.toMatch(/^(tel|sms):|wa\.me\/\+?\d|[?&]phone=/i);
    }
  });
});
