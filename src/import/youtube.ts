import { settingsStore } from '../lib/settings';
import type { TrackMeta } from '../lib/types';

/**
 * YouTube / YouTube Music playlist import through the official YouTube Data
 * API v3 (metadata only: titles are parsed into artist + title). Needs an API
 * key from Google Cloud Console with "YouTube Data API v3" enabled. Works for
 * public and unlisted playlists.
 */

const API = 'https://www.googleapis.com/youtube/v3';

export type YoutubeLink = { kind: 'playlist'; id: string } | { kind: 'videos'; ids: string[] };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * What a pasted YouTube link points at: a playlist (list=…), or plain videos —
 * `watch_videos?video_ids=a,b,c` (a list of songs with no playlist behind it),
 * `watch?v=…`, `youtu.be/…`, `shorts/…`.
 */
export function parseYoutubeLink(input: string): YoutubeLink | null {
  const id = parseYoutubePlaylistId(input);
  if (id) return { kind: 'playlist', id };
  const s = input.trim();
  const list = /[?&]video_ids=([^&#\s]+)/.exec(s);
  if (list) {
    const ids = [...new Set(decodeURIComponent(list[1]).split(',').map((x) => x.trim()).filter((x) => VIDEO_ID.test(x)))];
    return ids.length ? { kind: 'videos', ids } : null;
  }
  const one = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/.exec(s);
  return one ? { kind: 'videos', ids: [one[1]] } : null;
}

export function parseYoutubePlaylistId(input: string): string | null {
  const s = input.trim();
  // youtube.com/playlist?list=…, watch?v=…&list=…, music.youtube.com/playlist?list=…, youtu.be/…?list=…
  const m = /[?&]list=([A-Za-z0-9_-]{10,})/.exec(s);
  if (m) return m[1];
  // music.youtube.com/browse/VL… and our own /yt/playlist/… links
  const b = /\/(?:browse\/VL|yt\/playlist\/)([A-Za-z0-9_-]{10,})/.exec(s);
  if (b) return b[1];
  const bare = s.replace(/^VL/, '');
  return /^(PL|OL|UU|LL|FL|RD)[A-Za-z0-9_-]{10,}$/.test(bare) ? bare : null;
}

const JUNK = /\s*[([](?:official(?:\s+music)?\s+(?:video|audio|lyric video|visualizer)|lyrics?|lyric video|audio|video|hd|hq|4k|mv|m\/v|visualizer|remastered)[)\]]/gi;

/** "Artist - Title (Official Video)" → { artist, title } */
export function parseVideoTitle(title: string, channel: string): Pick<TrackMeta, 'artist' | 'title'> {
  const clean = title.replace(JUNK, '').replace(/\s{2,}/g, ' ').trim();
  const parts = clean.split(/\s+[-–—|]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  // "Artist - Topic" channels are YouTube Music auto-generated uploads
  return { title: clean, artist: channel.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim() };
}

function isoDuration(s: string | undefined) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(s ?? '');
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

async function api<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = settingsStore.get().youtubeApiKey.trim();
  if (!key) throw new Error('Add your YouTube Data API key in Settings first.');
  const res = await fetch(`${API}/${path}?${new URLSearchParams({ ...params, key })}`);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `YouTube API error ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchYoutubePlaylist(id: string, onProgress?: (n: number, total: number) => void) {
  const info: any = await api('playlists', { part: 'snippet', id });
  const snippet = info.items?.[0]?.snippet;
  if (!snippet) throw new Error('Playlist not found (it must be public or unlisted)');

  const metas: TrackMeta[] = [];
  let pageToken = '';
  do {
    const page: any = await api('playlistItems', {
      part: 'snippet,contentDetails',
      playlistId: id,
      maxResults: '50',
      ...(pageToken ? { pageToken } : {}),
    });
    const ids: string[] = page.items.map((it: any) => it.contentDetails?.videoId).filter(Boolean);
    // durations need a second call
    const details: any = ids.length ? await api('videos', { part: 'contentDetails', id: ids.join(',') }) : { items: [] };
    const durations = new Map<string, number | undefined>(
      details.items.map((v: any) => [v.id, isoDuration(v.contentDetails?.duration)]),
    );
    for (const it of page.items) {
      const s = it.snippet;
      if (!s || s.title === 'Deleted video' || s.title === 'Private video') continue;
      const parsed = parseVideoTitle(s.title, s.videoOwnerChannelTitle ?? '');
      metas.push({
        ...parsed,
        duration: durations.get(it.contentDetails?.videoId),
        artwork: s.thumbnails?.medium?.url ?? s.thumbnails?.default?.url,
      });
    }
    onProgress?.(metas.length, page.pageInfo?.totalResults ?? metas.length);
    pageToken = page.nextPageToken ?? '';
  } while (pageToken);

  return {
    name: snippet.title as string,
    description: (snippet.description as string) || undefined,
    coverUrl: snippet.thumbnails?.high?.url as string | undefined,
    tracks: metas,
  };
}
