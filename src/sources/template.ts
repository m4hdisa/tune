import type { Track } from '../lib/types';
import type { SourceKindInfo } from './types';

/**
 * TEMPLATE — copy this file to build your own music source.
 *
 * Steps:
 *  1. Copy to e.g. `myapi.ts`, rename `templateSourceKind`, set `kind`.
 *  2. Implement search / match / getStreamUrl against your backend.
 *  3. Add it to SOURCE_KINDS in `registry.ts`.
 *  4. In the app: Settings → Music sources → Add source.
 *
 * Rules the rest of the app relies on:
 *  - Track.id must be `${config.id}:${yourStableId}` and never change, because
 *    playlists, likes and downloads are stored by this id.
 *  - Fill `isrc` and `duration` whenever your backend knows them: imported
 *    playlists match on ISRC first, then on title + artist + duration.
 *  - getStreamUrl must return a URL the <audio> element can play. For offline
 *    downloads (capabilities.download = true) the server must send CORS
 *    headers (Access-Control-Allow-Origin) for the app's origin.
 *  - Keep secrets (API keys with write access, etc.) on your server, not here:
 *    everything in this file ships to the browser.
 */
export const templateSourceKind: SourceKindInfo = {
  kind: 'template',
  label: 'My API (template)',
  description: 'Starting point for a custom source. Not functional until implemented.',
  fields: [
    { key: 'baseUrl', label: 'API base URL', placeholder: 'https://music.example.com/api', type: 'url' },
    { key: 'token', label: 'Access token (optional)', type: 'password' },
  ],
  factory: (config) => {
    const base = config.options.baseUrl?.replace(/\/$/, '') ?? '';
    const headers: HeadersInit = config.options.token ? { Authorization: `Bearer ${config.options.token}` } : {};

    // Map one item of your API's response to a Track.
    const toTrack = (item: any): Track => ({
      id: `${config.id}:${item.id}`,
      sourceId: config.id,
      sourceTrackId: String(item.id),
      title: item.title,
      artist: item.artist,
      album: item.album,
      duration: item.duration,
      isrc: item.isrc,
      artworkKey: item.coverUrl,
      offline: false,
      addedAt: Date.now(),
    });

    return {
      id: config.id,
      name: config.name,
      kind: 'template',
      capabilities: { search: true, download: true },

      async search(query, limit = 30) {
        // Example: GET /search?q=...&limit=...
        const res = await fetch(`${base}/search?q=${encodeURIComponent(query)}&limit=${limit}`, { headers });
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        const items: any[] = await res.json();
        return items.map(toTrack);
      },

      async match(meta) {
        // Example: GET /match?isrc=...&title=...&artist=...&duration=...
        const params = new URLSearchParams({ title: meta.title, artist: meta.artist });
        if (meta.isrc) params.set('isrc', meta.isrc);
        if (meta.duration) params.set('duration', String(Math.round(meta.duration)));
        const res = await fetch(`${base}/match?${params}`, { headers });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Match failed (${res.status})`);
        return toTrack(await res.json());
        // Or: search, then pick with bestMatch(meta, results) from lib/match.ts.
      },

      async getStreamUrl(track) {
        // Example: the server returns a short-lived signed URL.
        const res = await fetch(`${base}/tracks/${encodeURIComponent(track.sourceTrackId)}/stream`, { headers });
        if (!res.ok) throw new Error(`Stream failed (${res.status})`);
        const { url } = await res.json();
        return url as string;
      },
    };
  },
};
