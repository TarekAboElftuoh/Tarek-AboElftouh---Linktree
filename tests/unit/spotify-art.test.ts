import { describe, expect, it } from 'vitest';
import { mapLanyardPresence } from '../../src/features/presence/presence-state';

const now = 1_800_000_000_000;
const art = (album_art_url: string) => mapLanyardPresence({
  listening_to_spotify: true,
  spotify: {
    song: 'Track', artist: 'Artist', track_id: 'track123', album_art_url,
    timestamps: { start: now - 2000, end: now + 6000 },
  },
}, now).spotify;

describe('Spotify album art', () => {
  it('passes art served by https://i.scdn.co', () => {
    expect(art('https://i.scdn.co/image/cover'))
      .toMatchObject({ status: 'playing', albumArtUrl: 'https://i.scdn.co/image/cover' });
  });

  it('rejects every other origin and keeps the track playing', () => {
    for (const url of ['https://i.scdn.co.evil.test/x', 'https://evil.test/i.scdn.co/x', 'http://i.scdn.co/x']) {
      expect(art(url)).toMatchObject({ status: 'playing', albumArtUrl: null });
    }
  });
});
