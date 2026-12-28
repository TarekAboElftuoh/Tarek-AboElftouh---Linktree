import { sanitizeUrl } from '../../lib/dom';
import type { LanyardActivity, LanyardState, SteamStatus } from '../../lib/types';

type StatusEmoji = { name: string | null; url: string | null };
export type DiscordPresence = {
  status: LanyardState['discord_status'] | 'unavailable';
  customStatus: { text: string | null; emoji: StatusEmoji | null } | null;
  game: string | null;
  games: string[];
  coding: string | null;
};
export type SteamPresence = { status: SteamStatus['status'] | 'unavailable'; game: string | null };
export type SpotifyPresence =
  | {
    status: 'playing';
    track: string;
    artist: string;
    albumArtUrl: string | null;
    trackUrl: string;
    timestamps: { start: number; end: number };
  }
  | { status: 'offline' | 'unavailable' };
export type TwitchPresence = { status: 'live'; title: string; url: string }
  | { status: 'offline' | 'unavailable' };
export type PlayStationPresence = { status: 'active'; game: string | null } | { status: 'inactive' };
export type LanyardPresence = {
  discord: DiscordPresence;
  spotify: SpotifyPresence;
  twitch: TwitchPresence;
  playstation: PlayStationPresence;
};
export type PresenceState = LanyardPresence & { steam: SteamPresence };

const discordStatuses = ['online', 'idle', 'dnd', 'offline'];
const steamStatuses = ['in-game', 'online', 'away', 'offline'];
const steamSources = ['push', 'api', 'xml', 'mini'];
export const editorName = /visual studio code|^code$|vscodium|cursor|neovim|^vim$|intellij|webstorm|pycharm|sublime|rider|android studio/i;

const record = (input: unknown): Record<string, unknown> | undefined =>
  input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
const text = (value: unknown): string | null => typeof value === 'string' ? value.trim() || null : null;

function httpsUrl(input: unknown): string | null {
  const url = sanitizeUrl(input);
  return url?.startsWith('https:') ? url : null;
}

function spotifyArtUrl(input: unknown): string | null {
  const url = httpsUrl(input);
  return url && new URL(url).href.startsWith('https://i.scdn.co/') ? url : null;
}

function statusEmoji(input: unknown): StatusEmoji | null {
  const emoji = record(input);
  const name = text(emoji?.name);
  const id = text(emoji?.id);
  const url = id && /^\d{16,20}$/.test(id) ? `https://cdn.discordapp.com/emojis/${id}.webp?size=32` : null;
  return name || url ? { name, url } : null;
}

export function normalizeActivityName(name: string | null | undefined): string {
  return (name ?? '')
    .replace(/[™®©]/g, '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isPlayStationActivity(activity: LanyardActivity): boolean {
  return activity.type === 0 && (
    activity.platform === 'ps5' || activity.platform === 'ps4'
    || activity.application_id === '1008824207797305464'
    || /playstation/i.test(activity.name ?? '') || /playstation/i.test(activity.details ?? '')
  );
}

export function twitchUrl(input: unknown): string | null {
  const url = httpsUrl(input);
  return url && /(^|\.)twitch\.tv$/i.test(new URL(url).hostname) ? url : null;
}

function discordActivity(input: unknown): LanyardActivity[] | null {
  if (!Array.isArray(input)) return null;
  return input.flatMap((item) => {
    const a = record(item);
    if (typeof a?.type !== 'number') return [];
    const emoji = record(a.emoji);
    return [{
      type: a.type,
      name: text(a.name) ?? undefined,
      state: text(a.state) ?? undefined,
      details: text(a.details) ?? undefined,
      url: text(a.url) ?? undefined,
      platform: text(a.platform) ?? undefined,
      application_id: text(a.application_id) ?? undefined,
      emoji: emoji ? { id: text(emoji.id) ?? undefined, name: text(emoji.name) ?? undefined } : undefined,
    }];
  });
}

function discordStatus(input: unknown): DiscordPresence['status'] {
  return typeof input === 'string' && discordStatuses.includes(input)
    ? input as LanyardState['discord_status'] : 'unavailable';
}

function spotifyPresence(data: Record<string, unknown> | undefined, now: number): SpotifyPresence {
  if (data?.discord_status === 'offline' || data?.listening_to_spotify === false) return { status: 'offline' };
  const spotify = record(data?.spotify);
  const timestamps = record(spotify?.timestamps);
  const { start, end } = timestamps ?? {};
  const track = text(spotify?.song);
  const artist = text(spotify?.artist);
  const id = text(spotify?.track_id);
  if (data?.listening_to_spotify !== true || !track || !artist || !id || !/^[a-z\d]+$/i.test(id)
      || typeof start !== 'number' || !Number.isFinite(start) || start < 0
      || typeof end !== 'number' || !Number.isFinite(end) || end <= start || end <= now) {
    return { status: 'unavailable' };
  }
  return {
    status: 'playing',
    track,
    artist,
    albumArtUrl: spotifyArtUrl(spotify?.album_art_url),
    trackUrl: `https://open.spotify.com/track/${id}`,
    timestamps: { start, end },
  };
}

export function getSpotifyProgress(
  track: Extract<SpotifyPresence, { status: 'playing' }>,
  now = Date.now(),
): { elapsedMs: number; durationMs: number; fraction: number } {
  const durationMs = track.timestamps.end - track.timestamps.start;
  const elapsedMs = Math.min(durationMs, Math.max(0, now - track.timestamps.start));
  return { elapsedMs, durationMs, fraction: elapsedMs / durationMs };
}

export function mapLanyardPresence(payload: unknown, now = Date.now()): LanyardPresence {
  const data = record(payload);
  const activities = discordActivity(data?.activities);
  const custom = activities?.find(({ type }) => type === 4);
  const customText = text(custom?.state);
  const emoji = statusEmoji(custom?.emoji);
  const psn = activities?.find(isPlayStationActivity);
  const psnGame = psn ? (psn.name ?? psn.details ?? null) : null;
  const psnNames = new Set([psn?.name, psn?.details].map(normalizeActivityName).filter(Boolean));
  const coding = activities?.find(
    (a) => a.type === 0 && Boolean(a.name) && !isPlayStationActivity(a) && editorName.test(a.name!),
  );
  const games = (activities ?? [])
    .filter((a): a is LanyardActivity & { name: string } => (
      a.type === 0
      && Boolean(a.name)
      && !isPlayStationActivity(a)
      && !editorName.test(a.name!)
      && !psnNames.has(normalizeActivityName(a.name))
    ))
    .map((a) => a.name);
  const stream = activities?.find(({ type, url }) => type === 1 && twitchUrl(url));
  const streamUrl = twitchUrl(stream?.url);
  return {
    discord: {
      status: discordStatus(data?.discord_status),
      customStatus: customText || emoji ? { text: customText, emoji } : null,
      game: games[0] ?? null,
      games,
      coding: coding?.name ?? null,
    },
    spotify: spotifyPresence(data, now),
    twitch: streamUrl
      ? { status: 'live', title: stream?.details ?? stream?.name ?? 'Twitch', url: streamUrl }
      : { status: activities ? 'offline' : 'unavailable' },
    playstation: psn ? { status: 'active', game: psnGame } : { status: 'inactive' },
  };
}

export function resolveDiscordGame(presence: PresenceState): string | null {
  const { discord, steam, playstation } = presence;
  if (discord.status === 'offline' || discord.status === 'unavailable') return null;
  const steamNorm = steam.status === 'in-game' ? normalizeActivityName(steam.game) : '';
  const psnNorm = playstation.status === 'active' ? normalizeActivityName(playstation.game) : '';
  const candidates = discord.games.length ? discord.games : (discord.game ? [discord.game] : []);
  for (const name of candidates) {
    const norm = normalizeActivityName(name);
    if (!norm) continue;
    if (steamNorm && norm === steamNorm) continue;
    if (psnNorm && norm === psnNorm) continue;
    if (/playstation/i.test(name)) continue;
    return name;
  }
  return null;
}

export function readLegacyLanyard(payload: unknown, now = Date.now()): LanyardState | null {
  const data = record(payload);
  const status = discordStatus(data?.discord_status);
  if (status === 'unavailable') return null;
  const spotify = spotifyPresence(data, now);
  return {
    discord_status: status,
    activities: discordActivity(data?.activities) ?? [],
    listening_to_spotify: spotify.status === 'playing',
    spotify: spotify.status === 'playing' ? {
      song: spotify.track,
      artist: spotify.artist,
      track_id: spotify.trackUrl.slice('https://open.spotify.com/track/'.length),
      album_art_url: spotify.albumArtUrl ?? '',
      timestamps: spotify.timestamps,
    } : null,
  };
}

export function readSteamStatus(payload: unknown, now = Date.now()): SteamStatus | null {
  const data = record(payload);
  if (data?.ok !== true || typeof data.status !== 'string' || !steamStatuses.includes(data.status)
      || typeof data.source !== 'string' || !steamSources.includes(data.source)
      || typeof data.updatedAt !== 'string') return null;
  const age = now - Date.parse(data.updatedAt);
  // Redis TTL plus the CDN's 15s fresh and 30s stale windows, with 5s of clock tolerance.
  const maxAge = data.source === 'push' ? 200_000 : 70_000;
  if (!Number.isFinite(age) || age < -5000 || age > maxAge) return null;
  return {
    ok: true,
    status: data.status as SteamStatus['status'],
    game: data.status === 'in-game' ? text(data.game) : null,
    details: data.status === 'in-game' ? text(data.details) : null,
    source: data.source as SteamStatus['source'],
    updatedAt: data.updatedAt,
  };
}

export function mapSteamPresence(payload: unknown, now = Date.now()): SteamPresence {
  const steam = readSteamStatus(payload, now);
  return steam ? { status: steam.status, game: steam.game } : { status: 'unavailable', game: null };
}
