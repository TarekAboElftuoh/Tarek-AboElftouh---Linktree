import { describe, expect, it } from 'vitest';
import { readLive } from '../../src/features/grid/live-line';
import { beamRoom } from '../../src/features/grid/room-light';
import { mapLanyardPresence, mapSteamPresence, type PresenceState } from '../../src/features/presence/presence-state';

const features = {
  discordStatusEnabled: true, codingEnabled: true, streamEnabled: true, githubEnabled: true, psnEnabled: true,
};
const all = () => true;
const NOW = 1_700_000_000_000;

function state(over: Partial<PresenceState> = {}): PresenceState {
  return { ...mapLanyardPresence(null), steam: mapSteamPresence(null), ...over };
}
const discord = (status: string, activities: unknown[] = []) =>
  mapLanyardPresence({ discord_status: status, activities, listening_to_spotify: false }, NOW);
const song = {
  status: 'playing' as const, track: 'Song', artist: 'Artist', albumArtUrl: null,
  trackUrl: 'https://open.spotify.com/track/a', timestamps: { start: 0, end: 1 },
};

describe('live line', () => {
  it('stays blank until a service answers, then reports the answer', () => {
    const blank = state();
    expect(readLive(blank, features, all, blank)?.text).toBe('');
    expect(readLive(state(), features, all, blank)?.text).toBe('Status unavailable');
    const offline = state({ ...discord('offline'), steam: { status: 'unavailable', game: null } });
    expect(readLive(offline, features, all, blank)).toMatchObject({ text: 'Offline', shape: 'offline', room: 'room-discord' });
  });

  it('puts a game before music, music before online, and online before busy', () => {
    const steam = { status: 'in-game' as const, game: 'Portal' };
    const busy = discord('dnd');
    expect(readLive(state({ ...busy, spotify: song, steam }), features, all))
      .toMatchObject({ text: 'In game: Portal', room: 'room-steam', level: 3 });
    expect(readLive(state({ ...busy, spotify: song, steam: { status: 'online', game: null } }), features, all))
      .toMatchObject({ text: 'Listening to Song', room: 'room-spotify' });
    expect(readLive(state({ ...busy, steam: { status: 'online', game: null } }), features, all)?.text).toBe('Online on Steam');
    expect(readLive(state({ steam: { status: 'away', game: null } }), features, all))
      .toMatchObject({ text: 'Away on Steam', room: 'room-steam', level: 1, shape: 'idle' });
    expect(readLive(state(busy), features, all)?.text).toBe('Do not disturb on Discord');
  });

  it('names a game without its title, and Discord and PlayStation games', () => {
    expect(readLive(state({ steam: { status: 'in-game', game: null } }), features, all)?.text).toBe('In game on Steam');
    expect(readLive(state(discord('online', [{ type: 0, name: 'Chess' }])), features, all)?.text).toBe('Playing: Chess');
    const psn = state({ playstation: { status: 'active', game: 'Astro' } });
    expect(readLive(psn, features, all)).toMatchObject({ text: 'In game: Astro', room: 'room-playstation' });
    expect(readLive(psn, { ...features, psnEnabled: false }, all)?.room).not.toBe('room-playstation');
  });

  it('only speaks for rooms that are on the wall', () => {
    const now = state({ ...discord('online'), steam: { status: 'in-game', game: 'Portal' } });
    expect(readLive(now, features, (id) => id !== 'room-steam')?.text).toBe('Online on Discord');
    expect(readLive(now, features, () => false)).toBeNull();
  });
});

describe('beam', () => {
  it('comes from one playing room at most, Steam first', () => {
    expect(beamRoom(new Map([['room-discord', 3], ['room-steam', 3], ['room-playstation', 3]]))).toBe('room-steam');
    expect(beamRoom(new Map([['room-discord', 3], ['room-steam', 2], ['room-playstation', 3]]))).toBe('room-playstation');
    expect(beamRoom(new Map([['room-discord', 2], ['room-steam', 2]]))).toBeNull();
  });
});
