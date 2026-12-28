import { subscribeLanyard } from './lanyard-ws';
import { mapLanyardPresence, mapSteamPresence, type PresenceState } from './presence-state';
import { initSteamPoller } from './steam-poller';

export function initPresence(onUpdate: (state: PresenceState) => void): () => void {
  let state: PresenceState = { ...mapLanyardPresence(null), steam: mapSteamPresence(null) };
  let expiryTimer: number | undefined;

  function expireSpotify(): void {
    window.clearTimeout(expiryTimer);
    if (state.spotify.status !== 'playing') return;
    const remaining = state.spotify.timestamps.end - Date.now();
    if (remaining > 0) {
      if (!document.hidden) expiryTimer = window.setTimeout(expireSpotify, Math.min(remaining, 2_147_483_647));
      return;
    }
    state = { ...state, spotify: { status: 'unavailable' } };
    onUpdate(state);
  }

  onUpdate(state);
  document.addEventListener('visibilitychange', expireSpotify);
  const stopLanyard = subscribeLanyard((payload) => {
    state = { ...state, ...mapLanyardPresence(payload) };
    expireSpotify();
    onUpdate(state);
  });
  const stopSteam = initSteamPoller((payload) => {
    state = { ...state, steam: mapSteamPresence(payload) };
    onUpdate(state);
  });

  return () => {
    stopLanyard();
    stopSteam();
    window.clearTimeout(expiryTimer);
    document.removeEventListener('visibilitychange', expireSpotify);
  };
}
