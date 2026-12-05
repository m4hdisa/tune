/** Metadata that describes a song, independent of where its audio lives. */
export interface TrackMeta {
  title: string;
  artist: string;
  album?: string;
  /** seconds */
  duration?: number;
  /** International Standard Recording Code — best key for matching across platforms. */
  isrc?: string;
  /** Remote artwork URL (e.g. from Spotify) used for display of missing items. */
  artwork?: string;
}

/** A playable song from one music source. */
export interface Track extends TrackMeta {
  /** Globally unique: `${sourceId}:${sourceTrackId}` */
  id: string;
  sourceId: string;
  sourceTrackId: string;
  /**
   * Artwork reference. Either an http(s) URL, or a media-cache key
   * (`art/<id>`) for artwork stored on the device.
   */
  artworkKey?: string;
  /** Audio is stored on the device and plays with no network. */
  offline: boolean;
  liked?: boolean;
  addedAt: number;
  /** Source-specific extra data (e.g. remote stream URL). */
  extra?: Record<string, unknown>;
  /** Used to skip duplicate local imports: `${name}|${size}` */
  fileKey?: string;
}

/** A non-track search hit (an artist channel, a playlist) shown as a card on the Search page. */
export interface SearchEntity {
  kind: 'artist' | 'playlist';
  /** Which source produced it (`youtube`, …). */
  sourceId: string;
  title: string;
  subtitle?: string;
  /** Remote artwork URL, when the source has one. */
  artwork?: string;
  /** In-app route that opens this entity, e.g. `/yt/channel/UC…`. */
  path: string;
}

export interface PlaylistItem {
  /** Stable key for React lists and reordering. */
  key: string;
  /** What the platform we imported from says the song is. */
  meta: TrackMeta;
  /** Library track this item plays; undefined = missing (no source has it yet). */
  trackId?: string;
}

export type ImportOrigin = 'spotify' | 'youtube' | 'soundcloud' | 'file' | 'manual';

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  items: PlaylistItem[];
  origin: ImportOrigin;
  originRef?: string;
  coverUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id?: number;
  trackId: string;
  playedAt: number;
  /** The song as it was when played, so streamed songs that are not in the library still count. */
  track?: Track;
}

export interface LyricLine {
  /** seconds */
  time: number;
  text: string;
}

export interface Lyrics {
  /** `${artist}|${title}` normalized */
  key: string;
  synced: LyricLine[] | null;
  plain: string | null;
  instrumental: boolean;
  /** false = nothing found (cached so we do not ask again every play) */
  found: boolean;
  fetchedAt: number;
}

export type RepeatMode = 'off' | 'all' | 'one';
export type ThemeMode = 'dark' | 'light' | 'system';
export type PlayerStyle = 'vinyl' | 'classic';

export interface SourceConfig {
  id: string;
  kind: string;
  name: string;
  enabled: boolean;
  /** kind-specific options, e.g. { url } for a remote catalog */
  options: Record<string, string>;
}

export interface EqPreset {
  name: string;
  gains: number[]; // 10 bands, dB
}

export type LyricsBackground = 'fluid' | 'mesh' | 'aurora' | 'waves' | 'cover';

export interface Settings {
  themeMode: ThemeMode;
  accent: string;
  tintBackground: boolean;
  /** Blurred colours of the playing song's artwork behind the whole app. */
  ambientArtwork: boolean;
  playerStyle: PlayerStyle;
  /** Floating controls: the app's own frosted glass, or liquid-glass-react's refracting "Liquid Glass". */
  glassStyle?: 'classic' | 'liquid';
  /** Lyrics page background: an animated gradient from the cover's colours, or the blurred cover itself. */
  lyricsBackground?: LyricsBackground;
  autoplay: boolean;
  /** Liking a song also downloads it for offline listening. */
  autoDownloadLiked: boolean;
  eqEnabled: boolean;
  eqGains: number[];
  eqPresetName: string;
  eqCustomPresets: EqPreset[];
  /** Audio output chosen in the app (a Chromium device id; '' or unset = the system's default). */
  audioOutput?: string;
  /** Its name, to find it again if the id changes (the browser's ids are per site and can be reset). */
  audioOutputLabel?: string;
  sources: SourceConfig[];
  spotifyClientId: string;
  youtubeApiKey: string;
}
