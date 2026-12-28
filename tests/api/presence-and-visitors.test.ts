import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mapSteamPresence } from '../../src/features/presence/presence-state';

const require = createRequire(import.meta.url);
const redis = require('../../api/_lib/redis');
const auth = require('../../api/_lib/auth');
const rateLimit = require('../../api/_lib/rate-limit');
const steam = require('../../api/steam-status');
const visitors = require('../../api/track-visit');

type Handler = (req: object, res: object) => Promise<unknown>;

async function call(
  handler: Handler,
  method: string,
  headers: Record<string, string> = {},
  body?: object,
) {
  const result = { status: 0, headers: {} as Record<string, string>, body: undefined as unknown };
  const res = {
    setHeader(name: string, value: string) { result.headers[name.toLowerCase()] = value; },
    status(code: number) { result.status = code; return res; },
    json(payload: unknown) { result.body = payload; return res; },
  };
  await handler({
    method,
    headers: { origin: 'https://ta13.online', 'x-real-ip': '203.0.113.7', ...headers },
    body,
  }, res);
  return result;
}

function ownerCookie() {
  let cookie = '';
  auth.createSession({ setHeader: (_name: string, value: string) => { cookie = value.split(';')[0]; } });
  return cookie;
}

beforeEach(() => {
  vi.stubEnv('STEAM_API_KEY', randomUUID());
  vi.stubEnv('VAULT_SESSION_SECRET', randomUUID());
});

describe('Steam route and client contract', () => {
  beforeEach(() => {
    vi.spyOn(redis, 'mget').mockResolvedValue([null, null]);
    vi.spyOn(redis, 'command').mockResolvedValue('OK');
  });

  it.each([
    [{ personastate: 1, gameextrainfo: 'Code Vein' }, 'in-game', 'Code Vein'],
    [{ personastate: 1, gameid: '123' }, 'in-game', null],
    [{ personastate: 3 }, 'away', null],
    [{ personastate: 0 }, 'offline', null],
  ])('maps a player summary to %s, preserving the cache policy', async (player, status, game) => {
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      expect(new URL(url).searchParams.has('key')).toBe(false);
      expect(Boolean(new Headers(options.headers).get('x-webapi-key'))).toBe(true);
      return Response.json({ response: { players: [player] } });
    });
    vi.stubGlobal('fetch', fetch);
    const res = await call(steam, 'GET');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, s-maxage=15, stale-while-revalidate=30');
    expect(mapSteamPresence(res.body)).toEqual({ status, game });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(redis.command).toHaveBeenCalledWith('SET', 'ta13_steam_live_cache', expect.any(String), 'EX', '20');
  });

  it('skips bad Redis data and recovers from a failed Redis write', async () => {
    vi.mocked(redis.mget).mockResolvedValue([
      '{"ok":true,"status":"offline","source":"none"}',
      JSON.stringify({ ok: true, status: 'in-game', source: 'api', updatedAt: '2020-01-01T00:00:00Z' }),
    ]);
    vi.mocked(redis.command).mockRejectedValue(new Error('Redis down'));
    vi.stubGlobal('fetch', async () => Response.json({ response: { players: [{ personastate: 1 }] } }));
    const res = await call(steam, 'GET');
    expect(mapSteamPresence(res.body)).toEqual({ status: 'online', game: null });
  });

  it('uses a valid push without fetching upstream', async () => {
    const push = { ok: true, status: 'offline', source: 'push', updatedAt: new Date().toISOString() };
    vi.mocked(redis.mget).mockResolvedValue([JSON.stringify(push), null]);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const res = await call(steam, 'GET');
    expect(res.body).toMatchObject(push);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('takes an unnamed miniprofile game over XML offline during a Redis outage', async () => {
    vi.mocked(redis.mget).mockRejectedValue(new Error('Redis down'));
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('?xml=1')) return new Response('<profile><onlineState>offline</onlineState></profile>');
      if (url.includes('/miniprofile/')) return new Response('<div class="miniprofile_gamesection"></div>');
      return Response.json({ response: { players: [{}] } });
    });
    const res = await call(steam, 'GET');
    expect(res.body).toMatchObject({ status: 'in-game', source: 'mini' });
    expect(mapSteamPresence(res.body)).toEqual({ status: 'in-game', game: null });
  });

  const community = (xml: string, mini: string) => {
    vi.stubEnv('STEAM_API_KEY', '');
    vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('?xml=1') ? xml : mini));
  };
  const xmlState = (state: string, extra = '') => `<profile><onlineState>${state}</onlineState>${extra}</profile>`;
  const playingMini = '<div class="miniprofile_gamesection"><span class="miniprofile_game_name">Game</span></div>';
  const onlineMini = '<span class="friend_status_online"></span>';

  it.each([
    ['offline'], ['online'], ['in-game'],
  ])('prefers the miniprofile game over XML %s', async (state) => {
    community(xmlState(state), playingMini);
    expect((await call(steam, 'GET')).body).toMatchObject({ status: 'in-game', source: 'mini', game: 'Game' });
  });

  it('prefers an online miniprofile over stale offline XML', async () => {
    community(xmlState('offline'), onlineMini);
    expect(await call(steam, 'GET')).toMatchObject({ status: 200, body: { status: 'online', source: 'mini', game: null } });
  });
  it('does not take "offline" from the miniprofile for a private profile', async () => {
    const hidden = xmlState('offline', '<visibilityState>1</visibilityState>');
    community(hidden, '<span class="friend_status_offline"></span>');
    expect((await call(steam, 'GET')).status).toBe(503);
    community(hidden, onlineMini);
    expect((await call(steam, 'GET')).body).toMatchObject({ status: 'online', source: 'mini' });
  });

  it('reads the miniprofile game when XML and the Web API cannot answer', async () => {
    vi.stubEnv('STEAM_API_KEY', '');
    vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('/miniprofile/')
      ? '<div class="miniprofile_gamesection"><span class="title miniprofile_gamename">Game</span></div>'
      : '<html>Profile unavailable</html>'));
    const res = await call(steam, 'GET');
    expect(res.body).toMatchObject({ status: 'in-game', game: 'Game', source: 'mini' });
  });

  it('rejects a mismatched Steam ID and ignores miniprofile markers in plain text', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('steampowered.com')) {
        return Response.json({ response: { players: [{ steamid: '1', personastate: 1 }] } });
      }
      return new Response('<body>border_color_in-game</body>');
    });
    expect((await call(steam, 'GET')).status).toBe(503);
  });

  it('reports unavailable without caching when every source fails', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    const res = await call(steam, 'GET');
    expect(res.status).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(mapSteamPresence(res.body)).toEqual({ status: 'unavailable', game: null });
    expect(redis.command).not.toHaveBeenCalled();
  });
});

describe('visitor counting', () => {
  const hll = new Set<string>();
  let legacyCount: number;
  const ua = 'Mozilla/5.0 Chrome/134.0';
  const post = (agent: string, deviceId = 'device-one', headers: Record<string, string> = {}) =>
    call(visitors, 'POST', { 'user-agent': agent, ...headers }, { deviceId });

  beforeEach(() => {
    hll.clear();
    legacyCount = 0;
    vi.spyOn(rateLimit, 'hit').mockResolvedValue({ allowed: true });
    vi.spyOn(redis, 'pipeline').mockImplementation(async () => [hll.size, legacyCount]);
    vi.spyOn(redis, 'command').mockImplementation(async (...command) => {
      const [op, key, value] = command as string[];
      if (op === 'EXISTS' || op === 'SISMEMBER') return 0;
      expect(key).toBe('ta13_visitors_hll');
      if (op === 'PFADD') {
        expect(value).toMatch(/^[a-f0-9]{64}$/);
        hll.add(value);
        return 1;
      }
      if (op === 'DEL') {
        expect(command).toEqual(['DEL', key, 'ta13_unique_visitors', 'ta13_total_visitors']);
        hll.clear();
        legacyCount = 0;
        return 1;
      }
      throw new Error('Unexpected Redis command');
    });
  });

  it('deduplicates parallel visits with a changed browser version or regenerated device ID', async () => {
    const repeated = await Promise.all([post(ua), post('mozilla/5.0   chrome/135.2', 'device-two')]);
    expect(repeated.map(({ body }) => body)).toEqual([{ ok: true }, { ok: true }]);
    expect(hll.size).toBe(1);
    await post(ua, 'device-three', { 'x-real-ip': '::ffff:203.0.113.7' });
    expect(hll.size).toBe(1);
    await post('Mozilla/5.0 Firefox/135.0');
    await post(ua, 'device-one', { 'x-real-ip': '203.0.113.8' });
    expect(hll.size).toBe(3);
  });

  it.each(['Googlebot', 'bingbot', 'curl/8.0', 'Playwright', 'HeadlessChrome', 'Vercel', 'UptimeRobot', ''])(
    'skips automation or missing User-Agent %j',
    async (agent) => {
      expect((await post(agent)).body).toEqual({ ok: true, skipped: 'bot' });
      expect(redis.command).not.toHaveBeenCalled();
    },
  );

  it('filters a valid owner cookie but still counts a visit with a forged cookie', async () => {
    const cookie = ownerCookie();
    expect((await post(ua, 'device-one', { cookie })).body).toEqual({ ok: true, skipped: 'owner' });
    expect(hll.size).toBe(0);
    await post(ua, 'device-one', { cookie: `${cookie}x` });
    expect(hll.size).toBe(1);
  });

  it('requires a secret for new fingerprints', async () => {
    vi.stubEnv('VAULT_SESSION_SECRET', '');
    expect((await post(ua)).status).toBe(503);
    expect(hll.size).toBe(0);
  });

  it('gates reads and resets, and reads zero after deleting the counter keys', async () => {
    await post(ua);
    legacyCount = 2;
    const headers = { cookie: ownerCookie() };
    expect((await call(visitors, 'GET')).status).toBe(401);
    expect((await call(visitors, 'DELETE')).status).toBe(401);
    expect((await call(visitors, 'GET', headers)).body).toEqual({ ok: true, count: 3 });
    expect(redis.pipeline).toHaveBeenCalledWith([['PFCOUNT', 'ta13_visitors_hll'], ['SCARD', 'ta13_unique_visitors']]);
    expect((await call(visitors, 'DELETE', headers)).body).toEqual({ ok: true, count: 0 });
    expect((await call(visitors, 'GET', headers)).body).toEqual({ ok: true, count: 0 });
  });
});
