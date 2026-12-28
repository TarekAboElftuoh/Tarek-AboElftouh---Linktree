import type { SteamStatus } from '../../lib/types';
import { readSteamStatus } from './presence-state';

const pollInterval = 30_000;
const requestTimeout = 15_000;

// Restate updatedAt on the visitor's clock, so a wrong clock cannot make fresh data look stale.
// The server's "now" is Date (when the CDN stored the response) plus Age (time since then).
function toVisitorClock(payload: unknown, headers: Headers): unknown {
  const updated = Date.parse((payload as { updatedAt?: string } | null)?.updatedAt ?? '');
  const sent = Date.parse(headers.get('date') ?? '');
  if (!Number.isFinite(updated) || !Number.isFinite(sent)) return payload;
  const age = Number(headers.get('age'));
  const serverNow = sent + (age > 0 ? age * 1000 : 0);
  return { ...(payload as object), updatedAt: new Date(updated + Date.now() - serverNow).toISOString() };
}

export function initSteamPoller(onUpdate: (status: SteamStatus | null) => void): () => void {
  let timer: number | undefined;
  let current: AbortController | undefined;
  let latest: SteamStatus | null = null;
  let delay = pollInterval;
  let failures = 0;

  async function poll(): Promise<void> {
    if (document.hidden || current) return;
    const started = performance.now();
    const request = new AbortController();
    current = request;
    const timeout = window.setTimeout(() => request.abort(), requestTimeout);

    try {
      const response = await fetch(`/api/steam-status?_=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'X-TA13-Steam-Live': '1' },
        signal: request.signal,
      });
      if (!response.ok) throw new Error('Steam status request failed');
      if (current !== request) return;
      const data = readSteamStatus(toVisitorClock(await response.json(), response.headers));
      if (current !== request) return;
      if (!data) throw new Error('Steam status unavailable');
      delay = pollInterval;
      failures = 0;
      latest = data;
      onUpdate(data);
    } catch {
      if (current !== request) return;
      delay = Math.min(delay * 2, 120_000);
      // One failed request keeps the last status on screen; a second one gives it up.
      if (++failures > 1 || !latest) {
        latest = null;
        onUpdate(null);
      }
    } finally {
      window.clearTimeout(timeout);
      if (current === request) {
        current = undefined;
        if (!document.hidden) {
          timer = window.setTimeout(poll, Math.max(0, started + delay - performance.now()));
        }
      }
    }
  }

  function pause(): void {
    window.clearTimeout(timer);
    current?.abort();
    current = undefined;
  }

  function resume(): void {
    if (document.hidden) return;
    delay = pollInterval;
    window.clearTimeout(timer);
    if (latest && !readSteamStatus(latest)) {
      latest = null;
      onUpdate(null);
    }
    void poll();
  }

  function onVisibilityChange(): void {
    if (document.hidden) {
      pause();
      return;
    }
    resume();
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener?.('focus', resume);
  window.addEventListener?.('online', resume);
  void poll();
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener?.('focus', resume);
    window.removeEventListener?.('online', resume);
    pause();
  };
}
