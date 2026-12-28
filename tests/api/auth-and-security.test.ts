// Contract tests: real handlers, fake Upstash behind a stubbed fetch, no network.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const login = require('../../api/vault-login.js');
const session = require('../../api/vault-session.js');
const vaultData = require('../../api/vault-data.js');
const trackVisit = require('../../api/track-visit.js');
const steam = require('../../api/steam-status.js');
const { parseVaultUpdate, safeUrl } = require('../../api/_lib/validation.js');
const baseLinks = require('../../data/links.json');

const REDIS = 'https://fake.upstash.test';
const ORIGIN = 'https://ta13.online';
const PIN = 'test-pin-not-real';
const SYNC = 'test-sync-token';

let store: Map<string, any>;
let redisDown: boolean;

function run([cmd, key, ...args]: string[]): unknown {
  const zset: Map<string, number> = store.get(key) ?? new Map();
  switch (cmd) {
    case 'GET': return store.get(key) ?? null;
    case 'MGET': return [key, ...args].map((k) => store.get(k) ?? null);
    case 'SET': store.set(key, args[0]); return 'OK';
    case 'EXISTS': return store.has(key) ? 1 : 0;
    case 'ZADD': store.set(key, zset.set(args[1], Number(args[0]))); return 1;
    case 'ZREM': return zset.delete(args[0]) ? 1 : 0;
    case 'ZCARD': return zset.size;
    case 'ZRANGE': {
      const first = [...zset].sort((a, b) => a[1] - b[1])[0];
      return first ? [first[0], String(first[1])] : [];
    }
    case 'ZREMRANGEBYSCORE':
      for (const [m, score] of zset) if (score <= Number(args[1])) zset.delete(m);
      return 0;
    case 'PEXPIRE': case 'PFADD': return 1;
    case 'PFCOUNT': case 'SCARD': case 'SISMEMBER': return 0;
    default: throw new Error(`unexpected redis command ${cmd}`);
  }
}

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

async function fakeFetch(input: string, init?: RequestInit) {
  const url = new URL(input);
  if (url.origin === REDIS) {
    if (redisDown) throw new Error('down');
    const body = JSON.parse(String(init?.body));
    if (url.pathname === '/') return reply({ result: run(body) });
    return reply(body.map((command: string[]) => ({ result: run(command) })));
  }
  if (url.hostname === 'api.steampowered.com') {
    return reply({ response: { players: [{ personastate: 1, gameextrainfo: 'Code Vein' }] } });
  }
  throw new Error(`unexpected host ${url.hostname}`);
}

async function call(handler: any, method: string, { body, headers = {} }: any = {}) {
  const out = { status: 0, body: undefined as any, headers: {} as Record<string, string> };
  const res = {
    setHeader(name: string, value: string) { out.headers[name.toLowerCase()] = value; },
    status(code: number) { out.status = code; return res; },
    json(payload: unknown) { out.body = payload; return res; },
    end() { return res; }
  };
  const req = {
    method,
    body,
    headers: { origin: ORIGIN, 'x-real-ip': '203.0.113.7', ...headers },
    socket: {}
  };
  await handler(req, res);
  return out;
}

const signIn = async () => {
  const res = await call(login, 'POST', { body: { pin: PIN } });
  expect(res.status).toBe(200);
  return { cookie: res.headers['set-cookie'].split(';')[0] };
};

const items = () =>
  baseLinks.map(({ id, subtitle, url, visible }: any) => ({ id, subtitle, url, visible }));

beforeEach(() => {
  store = new Map();
  redisDown = false;
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubEnv('KV_REST_API_URL', REDIS);
  vi.stubEnv('KV_REST_API_TOKEN', 'test-redis-token');
  vi.stubEnv('VAULT_PIN', PIN);
  vi.stubEnv('VAULT_SESSION_SECRET', 'test-session-secret');
  vi.stubEnv('STEAM_SYNC_TOKEN', SYNC);
  vi.stubEnv('STEAM_API_KEY', 'test-steam-key');
  vi.stubEnv('GITHUB_TOKEN', '');
});

describe('POST /api/vault-login', () => {
  it('compares PINs of any length through timingSafeEqual on equal-size digests', async () => {
    const spy = vi.spyOn(crypto, 'timingSafeEqual');
    for (const pin of ['x', `${PIN}-longer`]) {
      expect((await call(login, 'POST', { body: { pin } })).status).toBe(401);
    }
    expect(spy).toHaveBeenCalledTimes(2);
    for (const [a, b] of spy.mock.calls) expect(a.byteLength).toBe(b.byteLength);
  });

  it('locks out with 429 after 5 failures, even for the right PIN', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await call(login, 'POST', { body: { pin: 'wrong' } })).status).toBe(401);
    }
    const blocked = await call(login, 'POST', { body: { pin: PIN } });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.headers['set-cookie']).toBeUndefined();
  });
});

describe('logout revokes the jti', () => {
  it('rejects a replayed cookie on every session-gated route', async () => {
    const headers = await signIn();
    const probe = async () => [
      await call(session, 'GET', { headers }),
      await call(vaultData, 'POST', { headers, body: { bioQuote: 'hi' } }),
      await call(trackVisit, 'GET', { headers })
    ];
    expect((await probe()).map((r) => r.status)).toEqual([200, 200, 200]);

    expect((await call(login, 'DELETE', { headers })).status).toBe(200);

    const after = await probe();
    expect(after.map((r) => r.status)).toEqual([401, 401, 401]);
    expect(after[0].body).toMatchObject({ ok: false, authenticated: false });
  });

  it('vault-session reports authenticated, and fails closed without Redis', async () => {
    const headers = await signIn();
    const live = await call(session, 'GET', { headers });
    expect(live.body).toEqual({ ok: true, authenticated: true });
    redisDown = true;
    const down = await call(session, 'GET', { headers });
    expect(down.status).toBe(503);
    expect(down.body.authenticated).toBe(false);
  });

  it('vault-session rejects a missing or tampered cookie and non-GET methods', async () => {
    const { cookie } = await signIn();
    expect((await call(session, 'GET')).status).toBe(401);
    const forged = { cookie: `${cookie}x` };
    expect((await call(session, 'GET', { headers: forged })).status).toBe(401);
    expect((await call(session, 'POST')).status).toBe(405);
  });
});

describe('invalid Vault link fields', () => {
  const unsafe = ['javascript:alert(1)', 'data:text/html,hi', 'JaVaScRiPt:alert(1)'];

  it.each(unsafe)('rejects %s with 400 and writes nothing', async (url) => {
    const links = items();
    expect(parseVaultUpdate({ links }, baseLinks).error).toBeUndefined();
    links[0].url = url;
    expect(safeUrl(url)).toBe(false);
    expect(parseVaultUpdate({ links }, baseLinks).status).toBe(400);

    const headers = await signIn();
    const res = await call(vaultData, 'POST', { headers, body: { links } });
    expect(res.status).toBe(400);
    expect(store.has('ta13_links_overlay')).toBe(false);
  });

  it.each(['<b>Label</b>', 'Label\n', 'a'.repeat(61)])('rejects title %j without writing', async (title) => {
    const links = items();
    Object.assign(links[0], { title });
    const headers = await signIn();
    expect((await call(vaultData, 'POST', { headers, body: { links } })).status).toBe(400);
    expect(store.has('ta13_links_overlay')).toBe(false);
  });
});

describe('/api/vault-data settings', () => {
  it('round-trips layout and mode, and retires the legacy clock flag', async () => {
    store.set('ta13_spotify_enabled', 'false');
    const legacy = await call(vaultData, 'GET');
    expect(legacy.body).toMatchObject({ spotifyMode: 'hidden', spotifyEnabled: false });
    const headers = await signIn();
    expect((await call(vaultData, 'POST', { headers, body: { spotifyMode: 'invalid', bioQuote: 'test' } })).status)
      .toBe(400);
    expect(store.has('ta13_bio_quote')).toBe(false);
    const links = items().map((link: Record<string, unknown>, order: number) => ({ ...link, order }));
    Object.assign(links[0], { title: '  Chat with me  ', group: 'follow', visible: false, order: links.length });
    const liveFeatures = { ...legacy.body.liveFeatures, timeEnabled: true, psnEnabled: false };
    expect((await call(vaultData, 'POST', {
      headers, body: { links, spotifyMode: 'compact', liveFeatures }
    })).status).toBe(200);
    const { body } = await call(vaultData, 'GET');
    expect(body).toMatchObject({ spotifyMode: 'compact', spotifyEnabled: true, liveFeatures: { psnEnabled: false } });
    expect(body.liveFeatures).not.toHaveProperty('timeEnabled');
    expect(body.links.at(-1)).toMatchObject({
      ...links[0], title: 'Chat with me', order: links.length - 1
    });

    expect((await call(vaultData, 'POST', { headers, body: { links: items().reverse() } })).status).toBe(200);
    const updated = await call(vaultData, 'GET');
    expect(updated.body.links.at(-1)).toMatchObject({ id: links[0].id, group: 'follow', title: baseLinks[0].title });
    expect(updated.body.spotifyMode).toBe('compact');
  });
});

describe('/api/steam-status', () => {
  const push = (authorization?: string) =>
    call(steam, 'POST', {
      headers: authorization ? { authorization } : {},
      body: { status: 'online' }
    });

  it.each([undefined, '', 'Bearer wrong', `Basic ${SYNC}`, SYNC, `Bearer ${PIN}`])(
    'rejects Authorization %j with 401',
    async (header) => {
      expect((await push(header)).status).toBe(401);
      expect(store.has('ta13_steam_push')).toBe(false);
    }
  );

  it('accepts the sync token, and nothing when the token is unset', async () => {
    expect((await push(`Bearer ${SYNC}`)).status).toBe(200);
    vi.stubEnv('STEAM_SYNC_TOKEN', '');
    expect((await push(`Bearer ${SYNC}`)).status).toBe(401);
  });

  it('GET omits hasApiKey even when a key is configured', async () => {
    const res = await call(steam, 'GET');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'in-game', source: 'api' });
    expect(res.body).not.toHaveProperty('hasApiKey');
  });
});
