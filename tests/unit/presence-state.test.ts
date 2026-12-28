import { describe, expect, it } from 'vitest';
import { readDiscord, readSteam } from '../../src/features/grid/presence-view';
import {
  getSpotifyProgress,
  mapLanyardPresence,
  mapSteamPresence,
  readLegacyLanyard,
  resolveDiscordGame,
  type PresenceState,
} from '../../src/features/presence/presence-state';

const now = 1_800_000_000_000;
const spotify = {
  song: 'Track',
  artist: 'Artist',
  track_id: 'track123',
  album_art_url: 'https://i.scdn.co/image/cover',
  timestamps: { start: now - 2000, end: now + 6000 },
};
const steam = { ok: true, source: 'api', updatedAt: new Date(now).toISOString() };

describe('Lanyard presence', () => {
  it('forces Spotify offline immediately when Discord is offline while keeping Twitch and PlayStation', () => {
    const online = mapLanyardPresence({ discord_status: 'online', listening_to_spotify: true, spotify }, now);
    expect(online.spotify).toEqual({
      status: 'playing', track: 'Track', artist: 'Artist', albumArtUrl: spotify.album_art_url,
      trackUrl: 'https://open.spotify.com/track/track123', timestamps: spotify.timestamps,
    });
    if (online.spotify.status !== 'playing') throw new Error('Expected playback');
    expect(getSpotifyProgress(online.spotify, now)).toEqual({ elapsedMs: 2000, durationMs: 8000, fraction: 0.25 });
    expect(getSpotifyProgress(online.spotify, now - 3000).fraction).toBe(0);
    expect(getSpotifyProgress(online.spotify, now + 9000).fraction).toBe(1);

    const payload = {
      discord_status: 'offline',
      activities: [
        { type: 1, details: 'Streaming', url: 'https://www.twitch.tv/example' },
        { type: 0, name: 'Console game', platform: 'ps5' },
      ],
      listening_to_spotify: true,
      spotify,
    };
    const mapped = mapLanyardPresence(payload, now);
    expect(mapped.discord.status).toBe('offline');
    expect(mapped.spotify).toEqual({ status: 'offline' });
    expect(readLegacyLanyard(payload, now)).toMatchObject({
      discord_status: 'offline', listening_to_spotify: false, spotify: null,
    });
    expect(mapped.twitch).toEqual({
      status: 'live', title: 'Streaming', url: 'https://www.twitch.tv/example',
    });
    expect(mapped.playstation).toEqual({ status: 'active', game: 'Console game' });
  });

  it('maps custom text and emoji independently from its Discord status and game', () => {
    const mapped = mapLanyardPresence({
      discord_status: 'dnd',
      listening_to_spotify: false,
      activities: [
        null,
        { type: 4, state: 'Away', emoji: { id: '123456789012345678', name: 'wave' } },
        { type: 0, name: 'Cursor' },
        { type: 0, name: 'Game' },
        { type: 1, url: 'https://twitch.tv.example.com/live' },
      ],
    }, now);
    expect(mapped.discord).toEqual({
      status: 'dnd', game: 'Game', games: ['Game'], coding: 'Cursor',
      customStatus: {
        text: 'Away', emoji: { name: 'wave', url: 'https://cdn.discordapp.com/emojis/123456789012345678.webp?size=32' },
      },
    });
    expect(mapped.spotify.status).toBe('offline');
    expect(mapped.twitch.status).toBe('offline');
    expect(mapped.playstation.status).toBe('inactive');
  });

  it('distinguishes incomplete or expired telemetry from a report of offline', () => {
    expect(mapLanyardPresence(null, now)).toMatchObject({
      discord: { status: 'unavailable' }, spotify: { status: 'unavailable' },
      twitch: { status: 'unavailable' }, playstation: { status: 'inactive' },
    });
    expect(mapLanyardPresence({ listening_to_spotify: true, spotify }, now)).toMatchObject({
      discord: { status: 'unavailable' }, spotify: { status: 'playing' },
    });
    expect(mapLanyardPresence({ discord_status: 'idle', listening_to_spotify: true }, now)).toMatchObject({
      discord: { status: 'idle' }, spotify: { status: 'unavailable' },
    });
    expect(mapLanyardPresence({ listening_to_spotify: true, spotify }, spotify.timestamps.end).spotify.status)
      .toBe('unavailable');
  });
});

describe('Steam presence', () => {
  it('maps fresh online telemetry without a game', () => {
    expect(mapSteamPresence({ ...steam, status: 'online', game: 'Old game' }, now))
      .toEqual({ status: 'online', game: null });
  });

  it('requires a real Steam source to report offline', () => {
    expect(mapSteamPresence({ ...steam, status: 'offline' }, now)).toEqual({ status: 'offline', game: null });
    expect(mapSteamPresence({ ...steam, status: 'offline', source: 'none' }, now).status).toBe('unavailable');
    expect(mapSteamPresence(null, now).status).toBe('unavailable');
    expect(mapSteamPresence({ ok: false, error: 'unavailable' }, now).status).toBe('unavailable');
  });

  it('shows a recent game and rejects stale snapshots', () => {
    const playing = { ...steam, source: 'push', status: 'in-game', game: 'Game' };
    expect(mapSteamPresence(playing, now + 150_000)).toEqual({ status: 'in-game', game: 'Game' });
    expect(mapSteamPresence(playing, now + 201_000)).toEqual({ status: 'unavailable', game: null });
    expect(mapSteamPresence({ ...steam, status: 'online' }, now + 86_400_000).status).toBe('unavailable');
  });

  it('accepts the CDN stale window for upstream snapshots and rejects older telemetry', () => {
    const playing = { ...steam, status: 'in-game', game: 'Game' };
    expect(mapSteamPresence(playing, now + 65_000)).toEqual({ status: 'in-game', game: 'Game' });
    expect(mapSteamPresence(playing, now + 70_001)).toEqual({ status: 'unavailable', game: null });
  });
});

describe('Activity routing and deduplication', () => {
  const allOn = { discordStatusEnabled: true, codingEnabled: true };
  const makeState = (lanyardPayload: unknown, steamPayload: unknown): PresenceState => ({
    ...mapLanyardPresence(lanyardPayload, now),
    steam: mapSteamPresence(steamPayload, now),
  });

  it('routes a Steam game exclusively to Steam and falls back on Discord', () => {
    const state = makeState(
      {
        discord_status: 'online',
        activities: [
          { type: 4, state: 'Chilling' },
          { type: 0, name: 'counter-strike 2™' },
        ],
      },
      { ...steam, status: 'in-game', game: 'Counter-Strike 2' },
    );
    expect(readSteam(state.steam)).toEqual({
      level: 3, shape: 'active', word: 'In game', doing: 'Counter-Strike 2',
    });
    expect(resolveDiscordGame(state)).toBeNull();
    expect(readDiscord(state, allOn)).toEqual({
      level: 2, shape: 'online', word: 'Online', doing: 'Chilling', emoji: null,
    });
  });

  it('shows non-Steam games on Discord at active level even when dnd or idle', () => {
    const dndState = makeState(
      {
        discord_status: 'dnd',
        activities: [
          { type: 4, state: 'Busy' },
          { type: 0, name: 'osu!' },
        ],
      },
      { ...steam, status: 'online' },
    );
    expect(readSteam(dndState.steam)).toEqual({ level: 2, shape: 'online', word: 'Online' });
    expect(resolveDiscordGame(dndState)).toBe('osu!');
    expect(readDiscord(dndState, allOn)).toEqual({
      level: 3, shape: 'active', word: 'Playing', doing: 'osu!',
    });

    const onlineState = makeState(
      {
        discord_status: 'online',
        activities: [{ type: 0, name: 'VALORANT' }],
      },
      { ...steam, status: 'offline' },
    );
    expect(readSteam(onlineState.steam)).toEqual({ level: 0, shape: 'offline', word: 'Offline' });
    expect(readDiscord(onlineState, allOn)).toEqual({
      level: 3, shape: 'active', word: 'Playing', doing: 'VALORANT',
    });
  });

  it('routes PlayStation games exclusively to PlayStation and never duplicates on Discord', () => {
    const state = makeState(
      {
        discord_status: 'online',
        activities: [
          { type: 4, state: 'Couch time' },
          { type: 0, name: 'Spider-Man 2', platform: 'ps5' },
          { type: 0, name: 'spider-man 2' },
        ],
      },
      { ...steam, status: 'offline' },
    );
    expect(state.playstation).toEqual({ status: 'active', game: 'Spider-Man 2' });
    expect(state.discord.game).toBeNull();
    expect(resolveDiscordGame(state)).toBeNull();
    expect(readDiscord(state, allOn)).toEqual({
      level: 2, shape: 'online', word: 'Online', doing: 'Couch time', emoji: null,
    });
  });

  it('keeps a non-Steam game when Steam owns another simultaneous game and respects coding toggle', () => {
    const dualState = makeState(
      {
        discord_status: 'idle',
        activities: [
          { type: 0, name: 'Hades II' },
          { type: 0, name: 'osu!' },
        ],
      },
      { ...steam, status: 'in-game', game: 'Hades II' },
    );
    expect(resolveDiscordGame(dualState)).toBe('osu!');
    expect(readDiscord(dualState, allOn)).toEqual({
      level: 3, shape: 'active', word: 'Playing', doing: 'osu!',
    });

    const codingState = makeState(
      {
        discord_status: 'online',
        activities: [
          { type: 4, state: 'Shipping' },
          { type: 0, name: 'Cursor' },
        ],
      },
      { ...steam, status: 'offline' },
    );
    expect(readDiscord(codingState, allOn)).toEqual({
      level: 2, shape: 'online', word: 'Online', doing: 'Cursor',
    });
    expect(readDiscord(codingState, { discordStatusEnabled: true, codingEnabled: false })).toEqual({
      level: 2, shape: 'online', word: 'Online', doing: 'Shipping', emoji: null,
    });
  });
});
