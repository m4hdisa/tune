import { hasPersian } from '../lib/persian';
import type { Track } from '../lib/types';
import type { SourceKindInfo } from './types';

/**
 * Internet radio from the community Radio Browser directory
 * (https://www.radio-browser.info). Free, no key. Live streams cannot be
 * downloaded or matched to playlist songs. Only HTTPS streams are listed,
 * because browsers block http audio inside an https app.
 */

const SERVERS = ['https://de1.api.radio-browser.info', 'https://fi1.api.radio-browser.info', 'https://at1.api.radio-browser.info'];

interface Station {
  stationuuid: string;
  name: string;
  url_resolved: string;
  favicon?: string;
  country?: string;
  countrycode?: string;
  language?: string;
  clickcount?: number;
  votes?: number;
  tags?: string;
  codec?: string;
  bitrate?: number;
}

async function get<T>(path: string): Promise<T> {
  let lastError: unknown;
  for (const server of SERVERS) {
    try {
      const res = await fetch(server + path);
      if (res.ok) return (await res.json()) as T;
      lastError = new Error(`Radio directory error ${res.status}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

export const radioSourceKind: SourceKindInfo = {
  kind: 'radio',
  label: 'Internet radio',
  description: 'Thousands of live radio stations from radio-browser.info. Streams only (no offline).',
  fields: [],
  factory: (config) => {
    const toTrack = (s: Station): Track => {
      const tag = s.tags?.split(',').map((t) => t.trim()).filter(Boolean)[0];
      return {
        id: `${config.id}:${s.stationuuid}`,
        sourceId: config.id,
        sourceTrackId: s.stationuuid,
        title: s.name.replace(/\s*\((?:https?\s*)?stream\)\s*/i, ' ').replace(/\s{2,}/g, ' ').trim() || s.name.trim(),
        artist: [s.country, tag].filter(Boolean).join(' · ') || 'Live radio',
        artworkKey: s.favicon?.startsWith('https://') ? s.favicon : undefined,
        offline: false,
        addedAt: Date.now(),
        extra: {
          url: s.url_resolved,
          live: true,
          popularity: (s.clickcount ?? 0) * 20 + (s.votes ?? 0),
          persian: s.countrycode === 'IR' || /persian|farsi|iran/i.test(`${s.tags} ${s.language}`) || hasPersian(s.name),
        },
      };
    };
    const usable = (s: Station) => s.url_resolved?.startsWith('https://') && s.name?.trim();
    const dedupe = (list: Station[]) => {
      const seen = new Set<string>();
      return list.filter((s) => {
        const k = s.name.trim().toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    };

    return {
      id: config.id,
      name: config.name,
      kind: 'radio',
      capabilities: { search: true, download: false },

      async search(query, limit = 30) {
        const q = encodeURIComponent(query.trim());
        if (!q) return [];
        const [byName, byTag] = await Promise.all([
          get<Station[]>(`/json/stations/search?name=${q}&limit=60&hidebroken=true&order=clickcount&reverse=true`),
          get<Station[]>(`/json/stations/search?tag=${q}&limit=40&hidebroken=true&order=clickcount&reverse=true`).catch(() => []),
        ]);
        return dedupe([...byName, ...byTag].filter(usable)).slice(0, limit).map(toTrack);
      },

      async match() {
        return null; // stations are not songs
      },

      async getStreamUrl(track) {
        const url = track.extra?.url;
        if (typeof url !== 'string') throw new Error('Station has no stream URL');
        return url;
      },

      async browse() {
        const [persianTag, farsiLang, iran, top] = await Promise.all([
          get<Station[]>('/json/stations/search?tag=persian&limit=60&hidebroken=true&order=clickcount&reverse=true').catch(() => []),
          get<Station[]>('/json/stations/search?language=farsi&limit=60&hidebroken=true&order=clickcount&reverse=true').catch(() => []),
          get<Station[]>('/json/stations/search?countrycode=IR&limit=60&hidebroken=true&order=clickcount&reverse=true').catch(() => []),
          get<Station[]>('/json/stations/topclick/80').catch(() => []),
        ]);
        const persian = dedupe([...persianTag, ...farsiLang, ...iran].filter(usable))
          .sort((a, b) => (b.clickcount ?? 0) - (a.clickcount ?? 0))
          .slice(0, 20)
          .map(toTrack);
        return [
          { title: 'Persian radio', tracks: persian },
          { title: 'Popular radio stations', tracks: dedupe(top.filter(usable)).slice(0, 20).map(toTrack) },
        ].filter((s) => s.tracks.length);
      },
    };
  },
};
