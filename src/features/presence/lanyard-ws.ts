import type { LanyardState } from '../../lib/types';
import { readLegacyLanyard } from './presence-state';

const userId = '990945113335291964';

function isSnapshot(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return (typeof data.discord_status === 'string' && ['online', 'idle', 'dnd', 'offline'].includes(data.discord_status))
    || typeof data.listening_to_spotify === 'boolean' || Array.isArray(data.activities);
}

export function subscribeLanyard(onUpdate: (snapshot: unknown) => void): () => void {
  let socket: WebSocket | undefined;
  let heartbeat: number | undefined;
  let handshake: number | undefined;
  let reconnectTimer: number | undefined;
  let reconnectAttempts = 0;
  let socketHasSnapshot = false;
  let fallbackTimer: number | undefined;
  let fallbackRequest: AbortController | undefined;
  let fallbackDelay = 30_000;
  let fallbackAfter = Infinity;
  let stopped = false;

  function stopFallback(): void {
    window.clearTimeout(fallbackTimer);
    fallbackRequest?.abort();
    fallbackRequest = undefined;
  }

  async function pollFallback(): Promise<void> {
    if (document.hidden || socketHasSnapshot || fallbackRequest || !Number.isFinite(fallbackAfter)) return;
    if (Date.now() < fallbackAfter) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(pollFallback, fallbackAfter - Date.now());
      return;
    }
    const request = new AbortController();
    fallbackRequest = request;
    try {
      const response = await fetch('https://api.lanyard.rest/v1/users/' + userId, {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      });
      if (!response.ok) throw new Error('Lanyard status request failed');
      const result = await response.json();
      if (result?.success !== true || !isSnapshot(result.data)) throw new Error('Invalid Lanyard status');
      if (fallbackRequest !== request) return;
      fallbackDelay = 30_000;
      onUpdate(result.data);
    } catch {
      if (fallbackRequest !== request) return;
      fallbackDelay = Math.min(fallbackDelay * 2, 120_000);
      onUpdate(null);
    } finally {
      if (fallbackRequest === request) {
        fallbackRequest = undefined;
        fallbackAfter = Date.now() + fallbackDelay + Math.random() * fallbackDelay * 0.25;
        void pollFallback();
      }
    }
  }

  function retry(): void {
    if (stopped) return;
    const backoff = Math.min(1000 * 2 ** reconnectAttempts, 45_000);
    reconnectAttempts = Math.min(reconnectAttempts + 1, 6);
    reconnectTimer = window.setTimeout(connect, backoff * (0.75 + Math.random() * 0.5));
    if (fallbackAfter === Infinity) fallbackAfter = Date.now();
    void pollFallback();
  }

  function connect(): void {
    let connection: WebSocket;
    try {
      connection = new WebSocket('wss://api.lanyard.rest/socket');
    } catch {
      retry();
      return;
    }
    socket = connection;
    handshake = window.setTimeout(() => connection.close(), 12_000);
    connection.addEventListener('error', () => connection.close());
    connection.addEventListener('close', () => {
      if (socket !== connection) return;
      window.clearTimeout(handshake);
      window.clearInterval(heartbeat);
      socket = undefined;
      const hadSnapshot = socketHasSnapshot;
      socketHasSnapshot = false;
      if (hadSnapshot) onUpdate(null);
      retry();
    }, { once: true });
    connection.addEventListener('message', ({ data }) => {
      if (socket !== connection || connection.readyState !== WebSocket.OPEN || typeof data !== 'string') return;
      try {
        const frame = JSON.parse(data);
        if (frame?.op === 1 && Number.isFinite(frame.d?.heartbeat_interval)
            && frame.d.heartbeat_interval > 0) {
          window.clearInterval(heartbeat);
          heartbeat = window.setInterval(() => {
            if (connection.readyState === WebSocket.OPEN) connection.send('{"op":3}');
          }, frame.d.heartbeat_interval);
          connection.send(JSON.stringify({ op: 2, d: { subscribe_to_id: userId } }));
        } else if (frame?.op === 0 && ['INIT_STATE', 'PRESENCE_UPDATE'].includes(frame.t) && isSnapshot(frame.d)) {
          window.clearTimeout(handshake);
          socketHasSnapshot = true;
          reconnectAttempts = 0;
          fallbackAfter = Infinity;
          fallbackDelay = 30_000;
          stopFallback();
          onUpdate(frame.d);
        }
      } catch {
        // The next valid frame can still update presence.
      }
    });
  }

  function disconnect(): void {
    window.clearTimeout(reconnectTimer);
    window.clearTimeout(handshake);
    window.clearInterval(heartbeat);
    const connection = socket;
    socket = undefined;
    socketHasSnapshot = false;
    connection?.close();
  }

  function onVisibilityChange(): void {
    if (document.hidden) {
      stopFallback();
      return;
    }
    if (socketHasSnapshot) {
      // OPEN can outlive a suspended tab's network connection. Require a fresh snapshot.
      disconnect();
      connect();
    } else {
      void pollFallback();
    }
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  connect();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stopFallback();
    disconnect();
  };
}

export function initLanyardSocket(onUpdate: (state: LanyardState | null) => void): () => void {
  return subscribeLanyard((snapshot) => onUpdate(readLegacyLanyard(snapshot)));
}
