import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  parseRegDword,
  parseSteamProfile,
  parseSteamMiniProfile,
  resolveSteamState,
  formatStateKey
} = require('../../scripts/steam-sync-state.js');

const ACTIVE_USER = 1032511245;

describe('parseRegDword', () => {
  it('parses ActiveUser and RunningAppID hex DWORD values', () => {
    const activeOut =
      'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\ActiveProcess\n    ActiveUser    REG_DWORD    0x3d8adf0d\n';
    const appOut =
      'HKEY_CURRENT_USER\\Software\\Valve\\Steam\n    RunningAppID    REG_DWORD    0x2da\n';
    expect(parseRegDword(activeOut, 'ActiveUser')).toBe(1032511245);
    expect(parseRegDword(appOut, 'RunningAppID')).toBe(730);
  });

  it('returns 0 when the value is 0x0 or missing', () => {
    expect(parseRegDword('RunningAppID REG_DWORD 0x0', 'RunningAppID')).toBe(0);
    expect(parseRegDword('', 'RunningAppID')).toBe(0);
    expect(parseRegDword(null, 'RunningAppID')).toBe(0);
  });
});

describe('parseSteamProfile', () => {
  it('uses the full profile persona when the miniprofile says Offline', () => {
    const online = `
      <div class="profile_in_game persona online">
        <div class="profile_in_game_header">Currently Online</div>
      </div>
    `;
    const stale = `
      <div class="playersection_avatar border_color_offline"></div>
      <span class="friend_status_offline">Offline</span>
    `;
    expect(parseSteamProfile(stale)).toBeNull();
    expect(parseSteamProfile(online + stale)).toEqual({ status: 'online', game: null });
  });

  it('detects the full profile offline and in-game states', () => {
    expect(parseSteamProfile('<div class="profile_in_game persona offline">'))
      .toEqual({ status: 'offline', game: null });
    expect(parseSteamProfile(`
      <div class="profile_in_game persona in-game">
        <div class="profile_in_game_name">Counter-Strike 2 &amp; Friends</div>
      </div>
    `)).toEqual({ status: 'in-game', game: 'Counter-Strike 2 & Friends' });
  });

  it('detects away and snooze from full profile and miniprofile HTML', () => {
    expect(parseSteamProfile(`
      <div class="profile_in_game persona online">
        <div class="profile_in_game_header">Currently Away</div>
      </div>
    `)).toEqual({ status: 'away', game: null });
    expect(parseSteamProfile('<div class="profile_in_game persona snooze">'))
      .toEqual({ status: 'away', game: null });
    expect(parseSteamMiniProfile('<span class="friend_status_online">Away</span>'))
      .toEqual({ status: 'away', game: null });
    expect(parseSteamMiniProfile('<span class="friend_status_online">Snooze</span>'))
      .toEqual({ status: 'away', game: null });
    expect(parseSteamMiniProfile('<span class="friend_status_offline">Offline</span>'))
      .toEqual({ status: 'offline', game: null });
  });

  it('returns null for unrecognized HTML', () => {
    expect(parseSteamProfile('<html><body>500 Error</body></html>')).toBeNull();
    expect(parseSteamProfile('')).toBeNull();
  });
});

describe('resolveSteamState', () => {
  it('returns offline when Steam is closed', () => {
    expect(
      resolveSteamState({
        local: { running: false, activeUser: 0, appId: 0 },
        visibility: { status: 'online', game: null }
      })
    ).toEqual({ status: 'offline', game: null, appId: 0 });
  });

  it('returns offline when ActiveUser is 0 even if Steam is running', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: 0, appId: 0 },
        visibility: { status: 'online', game: null }
      })
    ).toEqual({ status: 'offline', game: null, appId: 0 });
  });

  it('returns offline when user is Invisible/Offline even with ActiveUser and RunningAppID', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 0 },
        visibility: { status: 'offline', game: null }
      })
    ).toEqual({ status: 'offline', game: null, appId: 0 });

    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 730 },
        visibility: { status: 'offline', game: null }
      })
    ).toEqual({ status: 'offline', game: null, appId: 0 });
  });

  it('does not publish offline when visibility cannot be confirmed', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 730 },
        visibility: null
      })
    ).toBeNull();
  });

  it('returns online when Steam is open, user is online, and no game is running', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 0 },
        visibility: { status: 'online', game: null }
      })
    ).toEqual({ status: 'online', game: null, appId: 0 });
  });

  it('never publishes a running game that the public profile does not show', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 730 },
        visibility: { status: 'online', game: null }
      })
    ).toEqual({ status: 'online', game: null, appId: 0 });
  });

  it('takes the game name from the public profile only', () => {
    const local = { running: true, activeUser: ACTIVE_USER, appId: 730 };
    expect(resolveSteamState({ local, visibility: { status: 'in-game', game: 'CS2' } }))
      .toEqual({ status: 'in-game', game: 'CS2', appId: 730 });
    expect(resolveSteamState({ local, visibility: { status: 'in-game', game: null } }))
      .toEqual({ status: 'in-game', game: null, appId: 730 });
  });

  it('returns in-game when the full profile reports a game even if local RunningAppID is 0', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 0 },
        visibility: { status: 'in-game', game: 'ELDEN RING' }
      })
    ).toEqual({ status: 'in-game', game: 'ELDEN RING', appId: 0 });
  });

  it('returns away when Steam reports away or snooze', () => {
    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 0 },
        visibility: { status: 'away', game: null }
      })
    ).toEqual({ status: 'away', game: null, appId: 0 });

    expect(
      resolveSteamState({
        local: { running: true, activeUser: ACTIVE_USER, appId: 730 },
        visibility: { status: 'away', game: null }
      })
    ).toEqual({ status: 'away', game: null, appId: 0 });
  });

  it('produces distinct state keys for status and game transitions', () => {
    const offline = formatStateKey({ status: 'offline', game: null, appId: 0 });
    const away = formatStateKey({ status: 'away', game: null, appId: 0 });
    const online = formatStateKey({ status: 'online', game: null, appId: 0 });
    const cs2 = formatStateKey({ status: 'in-game', game: 'Counter-Strike 2', appId: 730 });
    const dota = formatStateKey({ status: 'in-game', game: 'Dota 2', appId: 570 });
    expect(new Set([offline, away, online, cs2, dota]).size).toBe(5);
  });
});
