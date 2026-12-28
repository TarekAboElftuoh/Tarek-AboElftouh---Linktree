import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mapSteamPresence } from '../../src/features/presence/presence-state';

const require = createRequire(import.meta.url);
const redis = require('../../api/_lib/redis');
const rateLimit = require('../../api/_lib/rate-limit');
const steam = require('../../api/steam-status');

const PUSH_KEY = 'ta13_steam_push';
const CACHE_KEY = 'ta13_steam_live_cache';
const LAST_KEY = 'ta13_steam_last_good';
const xml = (state: string, game = '') => `<profile><onlineState>${state}</onlineState>${
  game && `<inGameInfo><gameName>${game}</gameName></inGameInfo>`}</profile>`;
const onlineMini = '<span class="friend_status_online"></span>';
const failed = () => new Response('', { status: 429 });

async function request(method: string, headers: Record<string, string> = {}, body?: object) {
  const result = { status: 0, headers: {} as Record<string, string>, body: {} as Record<string, unknown> };
  const res = {
    setHeader(name: string, value: string) { result.headers[name.toLowerCase()] = value; },
    status(code: number) { result.status = code; return res; },
    json(payload: Record<string, unknown>) { result.body = payload; return res; },
  };
  await steam({ method, headers, body }, res);
  return result;
}

const get = (headers?: Record<string, string>) => request('GET', headers);

function upstream(xmlBody: string, mini: () => Response, api = failed) {
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('api.steampowered.com')) return api();
    return url.includes('?xml=1') ? new Response(xmlBody) : mini();
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function storeLast(ageMs: number, source = 'mini') {
  const updatedAt = new Date(Date.now() - ageMs).toISOString();
  const last = { ok: true, status: 'in-game', game: 'Game', details: null, source, updatedAt };
  vi.mocked(redis.mget).mockResolvedValue([null, null, JSON.stringify(last)]);
  return updatedAt;
}

const writtenKeys = () => vi.mocked(redis.command).mock.calls.map((args) => args[1]);

describe('Steam fallback', () => {
  beforeEach(() => {
    vi.stubEnv('STEAM_API_KEY', '');
    vi.spyOn(redis, 'mget').mockResolvedValue([null, null, null]);
    vi.spyOn(redis, 'command').mockResolvedValue('OK');
    vi.spyOn(rateLimit, 'hit').mockResolvedValue({ allowed: true, release: vi.fn().mockResolvedValue(undefined) });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('atomically replaces the pushed game with online and clears both fallback records', async () => {
    vi.stubEnv('STEAM_SYNC_TOKEN', 'test-sync-token');
    const oldGame = {
      ok: true, status: 'in-game', game: 'Old Game', details: null, updatedAt: new Date().toISOString(),
    };
    const stored = new Map([
      [PUSH_KEY, JSON.stringify({ ...oldGame, source: 'push' })],
      [CACHE_KEY, JSON.stringify({ ...oldGame, source: 'mini' })],
      [LAST_KEY, JSON.stringify({ ...oldGame, source: 'mini' })],
    ]);
    vi.mocked(redis.mget).mockImplementation(async (...keys: string[]) => keys.map((key) => stored.get(key)));
    vi.spyOn(redis, 'pipeline').mockImplementation(async (commands: string[][]) => {
      for (const [, key, value] of commands) stored.set(key, value);
      return commands.map(() => 'OK');
    });
    const fetch = upstream(xml('in-game', 'Old Game'), failed);

    const res = await request('POST', { authorization: 'Bearer test-sync-token' }, { status: 'online', game: null });
    expect(res.status).toBe(200);
    expect(redis.pipeline).toHaveBeenCalledWith(
      [
        ['SET', PUSH_KEY, expect.any(String), 'EX', '150'],
        ['SET', CACHE_KEY, 'null', 'EX', '1'],
        ['SET', LAST_KEY, 'null', 'EX', '1'],
      ],
      { atomic: true },
    );
    expect(stored.get(CACHE_KEY)).toBe('null');
    expect(stored.get(LAST_KEY)).toBe('null');
    const live = await get();
    expect(live.headers['cache-control']).toBe('no-store');
    expect(live.body).toMatchObject({ status: 'online', game: null, source: 'push' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('prefers a push that arrived during the upstream request', async () => {
    const pushed = { ok: true, status: 'online', source: 'push', updatedAt: new Date().toISOString() };
    upstream(xml('online'), () => {
      vi.mocked(redis.mget).mockResolvedValue([JSON.stringify(pushed)]);
      return new Response('<div class="miniprofile_gamesection"></div>');
    });
    const res = await get();
    expect(res.body).toMatchObject({ status: 'online', game: null, source: 'push' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(redis.command).not.toHaveBeenCalled();
  });

  it('answers within the full budget when Redis and Steam hang', async () => {
    vi.useFakeTimers();
    try {
      const hanging = new Promise<never>(() => {});
      vi.mocked(redis.mget).mockReturnValue(hanging);
      vi.stubGlobal('fetch', vi.fn(() => hanging));
      const response = get();
      await vi.advanceTimersByTimeAsync(2550);
      expect(await response).toMatchObject({ status: 503 });
      expect(redis.command).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands cache writes to the runtime without waiting for Redis', async () => {
    const cache = Promise.withResolvers<string>();
    vi.mocked(redis.command).mockReturnValue(cache.promise);
    const contextKey = Symbol.for('@vercel/request-context');
    const waitUntil = vi.fn();
    const previous = Object.getOwnPropertyDescriptor(globalThis, contextKey);
    Object.defineProperty(globalThis, contextKey, { configurable: true, value: { get: () => ({ waitUntil }) } });
    try {
      upstream(xml('online'), () => new Response(onlineMini));
      expect(await get()).toMatchObject({ status: 200 });
      expect(waitUntil).toHaveBeenCalledExactlyOnceWith(expect.any(Promise));
    } finally {
      cache.resolve('OK');
      if (previous) Object.defineProperty(globalThis, contextKey, previous);
      else Reflect.deleteProperty(globalThis, contextKey);
    }
  });

  it('keeps the public fallback cache separate from uncached live polls', async () => {
    upstream(xml('online'), () => new Response(onlineMini));
    const regular = await get();
    const live = await get({ 'x-ta13-steam-live': '1' });
    expect(regular.headers).toMatchObject({
      vary: 'X-TA13-Steam-Live', 'cache-control': 'public, s-maxage=15, stale-while-revalidate=30',
    });
    expect(live.headers).toMatchObject({ vary: 'X-TA13-Steam-Live', 'cache-control': 'no-store' });
    expect(live.body).toMatchObject({ status: 'online', source: 'mini' });
    expect(redis.command).toHaveBeenCalledWith('SET', CACHE_KEY, expect.any(String), 'EX', '20');
  });

  it.each([
    ['online', onlineMini],
    ['offline', '<span class="friend_status_offline"></span>'],
  ])('lets a fresh %s miniprofile beat a stale XML game', async (status, mini) => {
    upstream(xml('in-game', 'Old Game'), () => new Response(mini));
    expect((await get()).body).toMatchObject({ status, game: null, source: 'mini' });
    expect(redis.command).toHaveBeenCalledWith('SET', LAST_KEY, expect.any(String), 'EX', '120');
  });

  it('serves the last good status when the miniprofile fails and XML says offline', async () => {
    const confirmedAt = storeLast(110_000);
    upstream(xml('offline'), failed);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, s-maxage=15, stale-while-revalidate=30');
    expect(res.body).toMatchObject({ status: 'in-game', source: 'mini', confirmedAt });
    // The client accepts it, and nothing is written that could extend its life.
    expect(mapSteamPresence(res.body)).toEqual({ status: 'in-game', game: 'Game' });
    expect(redis.command).not.toHaveBeenCalled();
  });

  it.each([
    ['the last good status has expired', () => storeLast(121_000)],
    ['the stored status came from XML', () => storeLast(1000, 'xml')],
    ['Redis is down', () => vi.mocked(redis.mget).mockRejectedValue(new Error('down'))],
  ])('returns an uncached 503 when %s', async (_name, arrange) => {
    arrange();
    upstream(xml('offline'), failed);
    const res = await get();
    expect(res.status).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(redis.command).not.toHaveBeenCalled();
  });

  it('does not take a game from XML alone', async () => {
    upstream(xml('in-game', 'Old Game'), failed);
    expect((await get()).status).toBe(503);
  });

  it('uses XML online as a last resort without keeping it as last good', async () => {
    upstream(xml('online'), failed);
    expect((await get()).body).toMatchObject({ status: 'online', source: 'xml' });
    expect(writtenKeys()).toEqual(['ta13_steam_live_cache']);
  });

  it('asks only the Web API when it is configured and answers', async () => {
    vi.stubEnv('STEAM_API_KEY', 'test-key');
    storeLast(1000);
    const fetch = upstream(xml('in-game', 'Old Game'), () => new Response(onlineMini),
      () => Response.json({ response: { players: [{ personastate: 1, gameextrainfo: 'New Game' }] } }));
    expect((await get()).body).toMatchObject({ status: 'in-game', game: 'New Game', source: 'api' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(writtenKeys()).toContain(LAST_KEY);
  });

  it('accepts away pushes and maps Steam API and miniprofile away/snooze states', async () => {
    vi.stubEnv('STEAM_SYNC_TOKEN', 'test-sync-token');
    const stored = new Map<string, string>();
    vi.mocked(redis.mget).mockImplementation(async (...keys: string[]) => keys.map((key) => stored.get(key) ?? null));
    vi.spyOn(redis, 'pipeline').mockImplementation(async (commands: string[][]) => {
      for (const [, key, value] of commands) stored.set(key, value);
      return commands.map(() => 'OK');
    });

    const pushed = await request('POST', { authorization: 'Bearer test-sync-token' }, { status: 'away', game: null });
    expect(pushed.status).toBe(200);
    const live = await get({ 'x-ta13-steam-live': '1' });
    expect(live.body).toMatchObject({ status: 'away', game: null, source: 'push' });
    expect(mapSteamPresence(live.body)).toEqual({ status: 'away', game: null });

    stored.clear();
    upstream(xml('online'), () => new Response('<span class="friend_status_online">Snooze</span>'));
    expect((await get()).body).toMatchObject({ status: 'away', game: null, source: 'mini' });

    vi.stubEnv('STEAM_API_KEY', 'test-key');
    upstream(xml('online'), failed, () => Response.json({ response: { players: [{ personastate: 3 }] } }));
    expect((await get()).body).toMatchObject({ status: 'away', game: null, source: 'api' });
  });

  it('logs a short reason without the key', async () => {
    vi.stubEnv('STEAM_API_KEY', 'test-key');
    upstream(xml('offline'), () => { throw new DOMException('slow', 'TimeoutError'); });
    await get();
    const lines = vi.mocked(console.warn).mock.calls.map((args) => args.join(' '));
    expect(lines).toEqual([
      'steam-status: api failed (http_429)',
      'steam-status: miniprofile failed (TimeoutError)',
    ]);
  });
});
