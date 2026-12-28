// P2 security hardening tests: steam push rate limit + strict schema,
// explicit CORS development check, __Host- cookie, and re-login revocation.
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const login = require('../../api/vault-login.js');
const session = require('../../api/vault-session.js');
const steam = require('../../api/steam-status.js');
const { originAllowed } = require('../../api/_lib/cors.js');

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
    case 'PEXPIRE': return 1;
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
  await handler({
    method,
    body,
    headers: { origin: ORIGIN, 'x-real-ip': '203.0.113.9', ...headers },
    socket: {}
  }, res);
  return out;
}

beforeEach(() => {
  store = new Map();
  redisDown = false;
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubEnv('KV_REST_API_URL', REDIS);
  vi.stubEnv('KV_REST_API_TOKEN', 'test-redis-token');
  vi.stubEnv('VAULT_PIN', PIN);
  vi.stubEnv('VAULT_SESSION_SECRET', 'test-session-secret');
  vi.stubEnv('STEAM_SYNC_TOKEN', SYNC);
});

describe('POST /api/steam-status hardening', () => {
  const push = (authorization: string, body: Record<string, unknown> = { status: 'online' }) =>
    call(steam, 'POST', { headers: { authorization }, body });

  it('locks out with 429 after 5 failed Bearer attempts, even with the valid token', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await push('Bearer wrong')).status).toBe(401);
    }
    const blocked = await push(`Bearer ${SYNC}`);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(store.has('ta13_steam_push')).toBe(false);
  });

  it('releases rate-limit slot on valid token and fails closed when Redis is down', async () => {
    for (let i = 0; i < 6; i += 1) {
      expect((await push(`Bearer ${SYNC}`)).status).toBe(200);
    }
    redisDown = true;
    expect((await push(`Bearer ${SYNC}`)).status).toBe(503);
  });

  it('rejects unknown extra JSON keys with 400 without writing to Redis', async () => {
    const res = await push(`Bearer ${SYNC}`, { status: 'online', extra: 'nope' });
    expect(res.status).toBe(400);
    expect(store.has('ta13_steam_push')).toBe(false);
  });
});

describe('CORS explicit development check', () => {
  const req = (origin: string, host = 'ta13.online') => ({ headers: { origin, host } });

  it('allows localhost only when VERCEL_ENV === development', () => {
    vi.stubEnv('VERCEL_ENV', 'development');
    expect(originAllowed(req('http://localhost:5173'))).toBe(true);

    for (const env of ['production', 'preview', '']) {
      vi.stubEnv('VERCEL_ENV', env);
      expect(originAllowed(req('http://localhost:5173'))).toBe(false);
    }
    delete process.env.VERCEL_ENV;
    expect(originAllowed(req('http://localhost:5173'))).toBe(false);
    expect(originAllowed(req('https://ta13.online'))).toBe(true);
  });
});

describe('__Host- vault cookie and re-login revocation', () => {
  it('issues __Host- cookie with strict flags and no Domain, and revokes prior jti on re-login', async () => {
    const first = await call(login, 'POST', { body: { pin: PIN } });
    expect(first.status).toBe(200);
    const setCookie = first.headers['set-cookie'];
    expect(setCookie).toMatch(/^__Host-ta13_vault_session=/);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).not.toMatch(/\bDomain=/i);

    const firstCookie = setCookie.split(';')[0];
    expect((await call(session, 'GET', { headers: { cookie: firstCookie } })).status).toBe(200);

    const second = await call(login, 'POST', {
      headers: { cookie: firstCookie },
      body: { pin: PIN }
    });
    expect(second.status).toBe(200);
    const secondCookie = second.headers['set-cookie'].split(';')[0];
    expect(secondCookie).not.toBe(firstCookie);

    expect((await call(session, 'GET', { headers: { cookie: firstCookie } })).status).toBe(401);
    expect((await call(session, 'GET', { headers: { cookie: secondCookie } })).status).toBe(200);
  });
});
