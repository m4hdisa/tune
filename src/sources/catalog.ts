import { kvGet, kvSet } from '../lib/db';
import { bestMatch, searchScore } from '../lib/match';
import type { Track } from '../lib/types';
import type { SourceKindInfo } from './types';

/**
 * A remote catalog described by one JSON file you host anywhere (your own
 * server, a bucket, a NAS). The server must send CORS headers so the app can
 * read the JSON and download songs for offline use.
 *
 * Format:
 * {
 *   "name": "My music",
 *   "tracks": [
 *     { "id": "1", "title": "...", "artist": "...", "album": "...",
 *       "duration": 215, "isrc": "USRC17607839",
 *       "url": "songs/1.mp3", "artwork": "covers/1.jpg" }
 *   ]
 * }
 * Relative `url` / `artwork` paths resolve against the JSON file's URL.
 */

interface CatalogEntry {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  isrc?: string;
  url: string;
  artwork?: string;
}

export const catalogSourceKind: SourceKindInfo = {
  kind: 'catalog',
  label: 'Remote catalog (JSON)',
  description: 'A JSON list of songs hosted on your own server. Streams online, downloads for offline.',
  fields: [{ key: 'url', label: 'Catalog JSON URL', placeholder: 'https://example.com/music/catalog.json', type: 'url' }],
  factory: (config) => {
    const catalogUrl = new URL(config.options.url || '', location.href).href;
    let cache: Promise<Track[]> | null = null;

    const toTrack = (e: CatalogEntry): Track => ({
      id: `${config.id}:${e.id}`,
      sourceId: config.id,
      sourceTrackId: String(e.id),
      title: e.title,
      artist: e.artist,
      album: e.album,
      duration: e.duration,
      isrc: e.isrc,
      artworkKey: e.artwork ? new URL(e.artwork, catalogUrl).href : undefined,
      offline: false,
      addedAt: Date.now(),
      extra: { url: new URL(e.url, catalogUrl).href },
    });

    async function load(): Promise<Track[]> {
      const kvKey = `catalog:${catalogUrl}`;
      try {
        const res = await fetch(catalogUrl, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
        const json = (await res.json()) as { tracks?: CatalogEntry[] };
        const entries = (json.tracks ?? []).filter((e) => e && e.id != null && e.title && e.url);
        await kvSet(kvKey, entries); // remembered for offline search
        return entries.map(toTrack);
      } catch (err) {
        const saved = await kvGet<CatalogEntry[]>(kvKey);
        if (saved) return saved.map(toTrack);
        cache = null; // retry next time
        throw err;
      }
    }

    const tracks = () => (cache ??= load());

    return {
      id: config.id,
      name: config.name,
      kind: 'catalog',
      capabilities: { search: true, download: true },

      async search(query, limit = 50) {
        return (await tracks())
          .map((t) => [t, searchScore(query, t)] as const)
          .filter(([, s]) => s > 0)
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit)
          .map(([t]) => t);
      },

      async match(meta) {
        return bestMatch(meta, await tracks());
      },

      async getStreamUrl(track) {
        const url = track.extra?.url;
        if (typeof url === 'string') return url;
        const fresh = (await tracks()).find((t) => t.id === track.id);
        if (!fresh) throw new Error('This song is no longer in the catalog.');
        return fresh.extra!.url as string;
      },
    };
  },
};
