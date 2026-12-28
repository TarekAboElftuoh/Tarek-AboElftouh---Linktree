export type LinkGroup = 'message' | 'follow' | 'play';
export type SpotifyMode = 'auto' | 'always' | 'compact' | 'hidden';

export type LinkItem = {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  visible: boolean;
  group?: LinkGroup;
  order?: number;
  live?: 'discord' | 'steam' | 'psn';
  onlyShowWhenActive?: boolean;
  onlyWhenActive?: boolean;
  hasLivePresence?: boolean;
  hasDiscordStatus?: boolean;
  hasSteamStatus?: boolean;
  hasPsnStatus?: boolean;
};

export type ConfiguredLink = LinkItem & { group: LinkGroup; order: number };
export type VaultLinkUpdate = Pick<ConfiguredLink, 'id' | 'subtitle' | 'url' | 'visible' | 'group' | 'order'> &
  Partial<Pick<ConfiguredLink, 'title'>>;

export interface VaultLiveFeatures {
  discordStatusEnabled: boolean;
  codingEnabled: boolean;
  streamEnabled: boolean;
  githubEnabled: boolean;
  psnEnabled: boolean;
}

export type VaultUpdate = Partial<{
  links: VaultLinkUpdate[];
  bioQuote: string;
  spotifyMode: SpotifyMode;
  liveFeatures: VaultLiveFeatures;
}>;

// Legacy controls in main.ts still address this key until the DOM port.
export interface LiveFeatures extends VaultLiveFeatures {
  timeEnabled: boolean;
}

export interface VaultData {
  ok: true;
  base: string;
  links: ConfiguredLink[] | null;
  bioQuote: string;
  spotifyEnabled: boolean;
  spotifyMode: SpotifyMode;
  liveFeatures: VaultLiveFeatures & { timeEnabled?: never };
}

export interface LanyardActivity {
  type: number;
  name?: string;
  state?: string;
  details?: string;
  url?: string;
  platform?: string;
  application_id?: string;
  emoji?: { id?: string; name?: string; animated?: boolean };
}

export interface LanyardState {
  discord_status: 'online' | 'idle' | 'dnd' | 'offline';
  activities: LanyardActivity[];
  listening_to_spotify: boolean;
  spotify: {
    song: string;
    artist: string;
    track_id: string;
    album_art_url: string;
    timestamps: { start: number; end: number };
  } | null;
}

export interface SteamStatus {
  ok: true;
  status: 'offline' | 'away' | 'online' | 'in-game';
  game: string | null;
  details: string | null;
  source: 'push' | 'api' | 'xml' | 'mini' | 'none';
  updatedAt: string;
}

export interface AppState {
  links: LinkItem[];
  bioQuote: string;
  spotifyEnabled: boolean;
  liveFeatures: LiveFeatures;
  lanyard: LanyardState | null;
  steam: SteamStatus | null;
}
