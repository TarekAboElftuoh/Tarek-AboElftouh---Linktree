import { setImmediate } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { mapSteamPresence } from '../../src/features/presence/presence-state';
import { initSteamPoller } from '../../src/features/presence/steam-poller';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const serverNow = Date.parse('2026-01-01T12:00:00Z');
const status = (updatedAt: number) => ({
  ok: true, source: 'xml', status: 'online', updatedAt: new Date(updatedAt).toISOString(),
});

function stubBrowser(fetchStatus: ReturnType<typeof vi.fn>) {
  const timers: (() => void)[] = [];
  vi.spyOn(performance, 'now').mockReturnValue(0);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('window', {
    setTimeout: (run: () => void, delay: number) => (delay === 15_000 ? 0 : timers.push(run)),
    clearTimeout: () => {},
  });
  vi.stubGlobal('fetch', fetchStatus);
  return timers;
}

it('keeps the next poll due after 30 seconds when the wall clock moves backwards', async () => {
  const wallClock = vi.spyOn(Date, 'now').mockReturnValue(serverNow);
  const fetchStatus = vi.fn(async () => {
    wallClock.mockReturnValue(serverNow - 60 * 60 * 1000);
    return Response.json(status(serverNow), {
      headers: { date: new Date(serverNow).toUTCString() },
    });
  });
  stubBrowser(fetchStatus);
  const schedule = vi.spyOn(window, 'setTimeout');
  const onUpdate = vi.fn();
  const stop = initSteamPoller(onUpdate);
  try {
    await setImmediate();
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'online' }));
    expect(schedule.mock.lastCall?.[1]).toBe(30_000);
  } finally {
    stop();
  }
});

it.each([-120_000, 120_000])('accepts fresh data when the visitor clock is off by %i ms', async (skew) => {
  const local = serverNow + skew;
  vi.spyOn(Date, 'now').mockReturnValue(local);
  // Stored by the CDN 40s ago, from data that was already 20s old: 60s old in all.
  const headers = { date: new Date(serverNow - 40_000).toUTCString(), age: '40' };
  stubBrowser(vi.fn(async () => Response.json(status(serverNow - 60_000), { headers })));
  const onUpdate = vi.fn();

  const stop = initSteamPoller(onUpdate);
  await setImmediate();
  stop();
  expect(onUpdate.mock.lastCall?.[0]?.updatedAt).toBe(new Date(local - 60_000).toISOString());
  expect(mapSteamPresence(onUpdate.mock.lastCall?.[0]).status).toBe('online');
});

it('still rejects data that is old by the server clock', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(serverNow - 120_000);
  const headers = { date: new Date(serverNow).toUTCString() };
  stubBrowser(vi.fn(async () => Response.json(status(serverNow - 86_400_000), { headers })));
  const onUpdate = vi.fn();

  const stop = initSteamPoller(onUpdate);
  await setImmediate();
  stop();
  expect(onUpdate).toHaveBeenLastCalledWith(null);
});

it('keeps the last status through one failure and drops it after two', async () => {
  let time = serverNow;
  vi.spyOn(Date, 'now').mockImplementation(() => time);
  const ok = async () => Response.json(status(time));
  const down = async () => new Response(null, { status: 503 });
  const timers = stubBrowser(vi.fn().mockImplementationOnce(ok).mockImplementationOnce(down)
    .mockImplementationOnce(ok).mockImplementationOnce(down).mockImplementationOnce(down));
  const onUpdate = vi.fn();
  const next = async () => {
    time += 120_000;
    timers.at(-1)?.();
    await setImmediate();
  };

  const stop = initSteamPoller(onUpdate);
  await setImmediate();
  await next();
  expect(onUpdate).toHaveBeenCalledTimes(1);
  await next();
  await next();
  expect(onUpdate).toHaveBeenCalledTimes(2);
  await next();
  stop();
  expect(onUpdate).toHaveBeenCalledTimes(3);
  expect(onUpdate).toHaveBeenLastCalledWith(null);
});

it('polls cache-busted and emits live game, away, and offline updates on the same tab', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(serverNow);
  const fetchStatus = vi.fn()
    .mockImplementationOnce(async () => Response.json(status(Date.now())))
    .mockImplementationOnce(async () => Response.json({
      ...status(Date.now()), status: 'in-game', source: 'push', game: 'Game A',
    }))
    .mockImplementationOnce(async () => Response.json({
      ...status(Date.now()), status: 'in-game', source: 'push', game: 'Game B',
    }))
    .mockImplementationOnce(async () => Response.json({
      ...status(Date.now()), status: 'away', source: 'push', game: null,
    }))
    .mockImplementationOnce(async () => Response.json({
      ...status(Date.now()), status: 'offline', source: 'push', game: null,
    }));
  const timers = stubBrowser(fetchStatus);
  const schedule = vi.spyOn(window, 'setTimeout');
  // Read each update as it arrives, as the page does: by the last poll the first is too old to show.
  const onUpdate = vi.fn((payload: unknown) => mapSteamPresence(payload));

  const stop = initSteamPoller(onUpdate);
  try {
    for (const elapsed of [0, 30_000, 60_000, 90_000, 120_000]) {
      now.mockReturnValue(serverNow + elapsed);
      if (elapsed) timers.at(-1)?.();
      await setImmediate();
      expect(schedule.mock.lastCall?.[1]).toBe(30_000);
    }
    expect(onUpdate.mock.results.map(({ value }) => value)).toEqual([
      { status: 'online', game: null },
      { status: 'in-game', game: 'Game A' },
      { status: 'in-game', game: 'Game B' },
      { status: 'away', game: null },
      { status: 'offline', game: null },
    ]);
    expect(fetchStatus).toHaveBeenCalledTimes(5);
    expect(fetchStatus.mock.calls.map(([url]) => url)).toEqual([
      `/api/steam-status?_=${serverNow}`,
      `/api/steam-status?_=${serverNow + 30_000}`,
      `/api/steam-status?_=${serverNow + 60_000}`,
      `/api/steam-status?_=${serverNow + 90_000}`,
      `/api/steam-status?_=${serverNow + 120_000}`,
    ]);
    for (const [, init] of fetchStatus.mock.calls) {
      expect(init).toEqual(expect.objectContaining({
        cache: 'no-store', headers: { 'X-TA13-Steam-Live': '1' },
      }));
    }
  } finally {
    stop();
  }
});

it('polls only while visible and recovers after a temporary API failure', async () => {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const schedule = vi.fn((run: () => void, _delay: number) => {
    timers.set(++nextTimer, run);
    return nextTimer;
  });
  const fetchStatus = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementationOnce(async () => Response.json({
      ok: true, source: 'api', status: 'online', updatedAt: new Date(Date.now()).toISOString(),
    }));
  const onUpdate = vi.fn();
  const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
  vi.spyOn(performance, 'now').mockReturnValue(0);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { setTimeout: schedule, clearTimeout: (id: number) => timers.delete(id) });
  vi.stubGlobal('fetch', fetchStatus);

  const stop = initSteamPoller(onUpdate);
  try {
    await setImmediate();
    expect(onUpdate).toHaveBeenLastCalledWith(null);
    expect(schedule.mock.lastCall?.[1]).toBe(60_000);

    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(timers.size).toBe(0);
    expect(fetchStatus).toHaveBeenCalledTimes(1);

    now.mockReturnValue(101_000);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    await setImmediate();
    expect(fetchStatus).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'online' }));
    expect(schedule.mock.lastCall?.[1]).toBe(30_000);
  } finally {
    stop();
  }
});

it('ignores an abandoned game response that finishes after the tab resumes', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(serverNow);
  let finishBody!: (body: unknown) => void;
  const body = new Promise((resolve) => { finishBody = resolve; });
  const fetchStatus = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: () => body, headers: new Headers() })
    .mockResolvedValueOnce(Response.json({ ...status(serverNow), source: 'push', game: null }));
  stubBrowser(fetchStatus);
  const onUpdate = vi.fn();
  const stop = initSteamPoller(onUpdate);

  try {
    await setImmediate();
    const request = fetchStatus.mock.calls[0][1] as RequestInit;
    Object.assign(document, { hidden: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request.signal?.aborted).toBe(true);

    Object.assign(document, { hidden: false });
    document.dispatchEvent(new Event('visibilitychange'));
    await setImmediate();
    finishBody({ ...status(serverNow), status: 'in-game', source: 'push', game: 'Game Name' });
    await setImmediate();

    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'online', game: null }));
  } finally {
    stop();
  }
});
