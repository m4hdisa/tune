import { bestMatch } from '../lib/match';
import type { Track } from '../lib/types';
import type { SourceKindInfo } from './types';

/**
 * Audius — a free, open music platform (mostly independent and electronic
 * artists). Public API, no key needed, CORS enabled, full-length streams.
 * https://docs.audius.org
 */

const API = 'https://api.audius.co/v1';
const APP_NAME = 'EVON_MUSIC';

interface AudiusTrack {
  id: string;
  title: string;
  duration?: number;
  isrc?: string | null;
  genre?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  is_delete?: boolean;
  play_count?: number;
  user?: { name?: string };
  artwork?: Record<string, string> | null;
}

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${API}${path}?${new URLSearchParams({ ...params, app_name: APP_NAME })}`);
  if (!res.ok) throw new Error(`Audius error ${res.status}`);
  return ((await res.json()) as { data: T }).data;
}

export const audiusSourceKind: SourceKindInfo = {
  kind: 'audius',
  label: 'Audius',
  description: 'Free, open music platform with independent artists. No account or key needed.',
  fields: [],
  factory: (config) => {
    const playable = (t: AudiusTrack) => t.is_streamable !== false && !t.is_stream_gated && !t.is_delete;
    const toTrack = (t: AudiusTrack): Track => ({
      id: `${config.id}:${t.id}`,
      sourceId: config.id,
      sourceTrackId: t.id,
      title: t.title,
      artist: t.user?.name ?? 'Unknown artist',
      duration: t.duration,
      isrc: t.isrc ?? undefined,
      artworkKey: t.artwork?.['480x480'] ?? t.artwork?.['150x150'],
      offline: false,
      addedAt: Date.now(),
      extra: { genre: t.genre, popularity: t.play_count ?? 0 },
    });
    const list = async (path: string, params: Record<string, string>) =>
      (await get<AudiusTrack[]>(path, params)).filter(playable).map(toTrack);

    return {
      id: config.id,
      name: config.name,
      kind: 'audius',
      capabilities: { search: true, download: true },

      search: (query, limit = 30) => list('/tracks/search', { query, limit: String(limit) }),

      async match(meta) {
        const results = await list('/tracks/search', { query: `${meta.artist} ${meta.title}`.trim(), limit: '10' });
        return bestMatch(meta, results);
      },

      async getStreamUrl(track) {
        return `${API}/tracks/${encodeURIComponent(track.sourceTrackId)}/stream?app_name=${APP_NAME}`;
      },

      async browse() {
        const [trending, underground] = await Promise.allSettled([
          list('/tracks/trending', { limit: '20', time: 'week' }),
          list('/tracks/trending/underground', { limit: '20' }),
        ]);
        return [
          { title: 'Trending on Audius', tracks: trending.status === 'fulfilled' ? trending.value : [] },
          { title: 'Underground picks', tracks: underground.status === 'fulfilled' ? underground.value : [] },
        ].filter((s) => s.tracks.length);
      },
    };
  },
};
