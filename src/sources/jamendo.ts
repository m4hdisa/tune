import { bestMatch } from '../lib/match';
import type { Track } from '../lib/types';
import type { SourceKindInfo } from './types';

/**
 * Jamendo — 600k+ Creative Commons tracks with free downloads.
 * Needs a free Client ID from https://devportal.jamendo.com (Settings → Add source).
 */

const API = 'https://api.jamendo.com/v3.0';

interface JamendoTrack {
  id: string;
  name: string;
  duration?: number;
  artist_name?: string;
  album_name?: string;
  image?: string;
  audio?: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
}

export const jamendoSourceKind: SourceKindInfo = {
  kind: 'jamendo',
  label: 'Jamendo',
  description: 'Creative Commons music, free to stream and download. Needs a free Client ID from devportal.jamendo.com.',
  fields: [{ key: 'clientId', label: 'Jamendo Client ID', placeholder: 'from devportal.jamendo.com' }],
  factory: (config) => {
    const clientId = config.options.clientId?.trim() ?? '';

    async function tracks(params: Record<string, string>): Promise<Track[]> {
      if (!clientId) throw new Error('Add your Jamendo Client ID in Settings → Music sources');
      const res = await fetch(`${API}/tracks/?${new URLSearchParams({ client_id: clientId, format: 'json', audioformat: 'mp32', imagesize: '300', ...params })}`);
      const json = await res.json();
      if (json.headers?.status !== 'success') throw new Error(json.headers?.error_message ?? `Jamendo error ${res.status}`);
      return (json.results as JamendoTrack[])
        .filter((t) => t.audio)
        .map((t) => ({
          id: `${config.id}:${t.id}`,
          sourceId: config.id,
          sourceTrackId: t.id,
          title: t.name,
          artist: t.artist_name ?? 'Unknown artist',
          album: t.album_name,
          duration: t.duration,
          artworkKey: t.image || undefined,
          offline: false,
          addedAt: Date.now(),
          extra: { url: t.audio, download: t.audiodownload_allowed ? t.audiodownload : undefined },
        }));
    }

    return {
      id: config.id,
      name: config.name,
      kind: 'jamendo',
      capabilities: { search: true, download: true },
      search: (query, limit = 30) => tracks({ search: query, limit: String(limit) }),
      async match(meta) {
        return bestMatch(meta, await tracks({ search: `${meta.artist} ${meta.title}`.trim(), limit: '10' }));
      },
      async getStreamUrl(track) {
        return String(track.extra?.url ?? '');
      },
      async getDownloadUrl(track) {
        return String(track.extra?.download ?? track.extra?.url ?? '');
      },
      async browse() {
        return [{ title: 'Popular on Jamendo this week', tracks: await tracks({ order: 'popularity_week', limit: '20' }) }];
      },
    };
  },
};
