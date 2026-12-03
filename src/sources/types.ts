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
}

export interface BrowseShelf {
  title: string;
  tracks: Track[];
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
