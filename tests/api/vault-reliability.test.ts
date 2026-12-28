import { createRequire } from 'node:module';
import { beforeEach, expect, it, vi } from 'vitest';
import links from '../../data/links.json';

const require = createRequire(import.meta.url);
const vaultData = require('../../api/vault-data');
const redis = require('../../api/_lib/redis');
const auth = require('../../api/_lib/auth');
const rateLimit = require('../../api/_lib/rate-limit');

async function request(method: 'GET' | 'POST') {
  const headers = new Headers();
  let status = 0;
  let body: unknown;
  const res = {
    setHeader: (name: string, value: string) => headers.set(name, value),
    status(code: number) { status = code; return res; },
    json(value: unknown) { body = value; },
  };
  await vaultData({
    method, headers: { origin: 'https://ta13.online' }, body: { links },
  }, res);
  return { headers, status, body };
}

beforeEach(() => {
  vi.spyOn(redis, 'mget').mockResolvedValue([null]);
  vi.spyOn(auth, 'verifySession').mockResolvedValue('ok');
  vi.spyOn(rateLimit, 'hit').mockResolvedValue({ allowed: true });
  vi.stubEnv('GITHUB_TOKEN', 'test-mirror-token');
});

it('distinguishes an unavailable Redis read from empty settings', async () => {
  const mget = vi.spyOn(redis, 'mget').mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce([null, null, null, null, null]);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const failure = await request('GET');
    expect(failure).toMatchObject({ status: 503, body: { ok: false, error: 'unavailable' } });
    expect(failure.headers.get('cache-control')).toBe('no-store');
  }
  expect(await request('GET')).toMatchObject({ status: 200, body: { ok: true, links: null } });
  expect(mget).toHaveBeenCalledTimes(3);
});

it('requires confirmed Redis persistence before attempting a GitHub mirror', async () => {
  vi.spyOn(redis, 'pipeline').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([]);
  const mirror = vi.fn(async () => new Response());
  vi.stubGlobal('fetch', mirror);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect(await request('POST')).toMatchObject({ status: 503, body: { ok: false } });
  }
  expect(mirror).not.toHaveBeenCalled();
});

it('reports a GitHub failure separately after the Redis save succeeds', async () => {
  const persist = vi.spyOn(redis, 'pipeline').mockResolvedValue(['OK']);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
  expect(await request('POST')).toMatchObject({
    status: 200, body: { ok: true, saved: { redis: true, github: false }, mirror: 'failed' },
  });
  expect(persist).toHaveBeenCalledWith(expect.any(Array), { atomic: true });
});
