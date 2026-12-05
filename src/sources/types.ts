import type { SearchEntity, SourceConfig, Track, TrackMeta } from '../lib/types';

/**
 * A music source: anything that can find songs and give the player a URL to
 * play. The rest of the app (player, playlists, import, offline downloads)
 * only talks to this interface, so new sources plug in without touching it.
 *
 * To add your own source: copy `template.ts`, implement it, and register the
 * factory in `registry.ts`.
 */
export interface MusicSource {
  /** Unique id of this configured source instance (from SourceConfig.id). */
  readonly id: string;
  readonly name: string;
  /** Factory kind, e.g. 'local', 'catalog'. */
  readonly kind: string;
  readonly capabilities: {
    /** Free-text search of the source's catalog. */
    search: boolean;
    /** Audio can be saved for offline playback (needs CORS for remote URLs). */
    download: boolean;
  };

  /** Free-text search. Return [] when unsupported. */
  search(query: string, limit?: number): Promise<Track[]>;

  /**
   * Find the playable track for imported metadata (title / artist / ISRC /
   * duration). Return null when this source does not have it. Used by
   * playlist import and by "re-match missing songs".
   */
  match(meta: TrackMeta): Promise<Track | null>;

  /**
   * URL the <audio> element can stream right now (http(s), blob: or
   * same-origin). Offline-downloaded tracks never reach this method.
   */
  getStreamUrl(track: Track): Promise<string>;

  /**
   * Optional: the URL getStreamUrl gave could not be played (refused, expired). The next getStreamUrl
   * should give another one; the player retries the song once after calling this.
   */
  streamFailed?(track: Track): void;

  /** Optional: URL to download for offline use, if different from the stream URL. */
  getDownloadUrl?(track: Track): Promise<string>;

  /**
   * Optional: non-track results for the search page (artist channels,
   * playlists). The returned `path` is an in-app route the UI can navigate to.
   */
  searchEntities?(query: string, limit?: number): Promise<SearchEntity[]>;

  /**
   * Optional: fetch the audio bytes yourself, for sources whose stream URL
   * cannot be read with `fetch()` (no CORS). Used instead of getDownloadUrl
   * when present; must resolve to a Blob ready for the media cache.
   */
  downloadAudio?(track: Track, onProgress?: (p: number) => void): Promise<Blob>;

  /** Optional: shelves for the Home "Discover" area (trending, popular, …). */
  browse?(): Promise<BrowseShelf[]>;

  /** Optional: songs like this one (a radio built from it), for "For You" on Home. */
  related?(track: Track): Promise<Track[]>;
}

export interface BrowseShelf {
  title: string;
  tracks: Track[];
  /** How Home lays it out: song cards (default), a ranked four-row grid, or round artist tiles. */
  style?: 'cards' | 'ranked' | 'artists';
  /** For style 'artists': the artist pages shown instead of tracks. */
  entities?: SearchEntity[];
  /** Position on Home, lowest first. */
  order?: number;
  /** What it is about, so Home can put the shelves a listener cares about first: 'persian', 'hiphop', 'pop', … */
  topics?: string[];
}

export type SourceFactory = (config: SourceConfig) => MusicSource;

export interface SourceKindInfo {
  kind: string;
  label: string;
  description: string;
  /** Options the settings screen asks for when adding this kind of source. */
  fields: { key: string; label: string; placeholder?: string; type?: 'text' | 'url' | 'password' }[];
  /** Only one instance allowed and it cannot be removed. */
  builtin?: boolean;
  factory: SourceFactory;
}
