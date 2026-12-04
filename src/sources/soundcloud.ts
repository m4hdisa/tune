import { bestMatch } from '../lib/match';
import type { Track } from '../lib/types';
import { canGetWithoutCors, nativeGet } from './nativeGet';
import type { SourceKindInfo } from './types';

/**
 * SoundCloud: full-length songs from its public web API (api-v2), the way the SoundCloud website itself
 * calls it. The same approach as TrackSearch (Apache-2.0) and unstream (MIT):
 *
 *  - client_id: read from SoundCloud's own JavaScript bundles (a-v2.sndcdn.com/assets/*.js, newest last,
 *    so they are tried last-first), cached on the device and read again when the API answers 401 / 403;
 *    not more than once in five minutes, since a refusal right after a fresh read means the address is
 *    refused, not the id (unstream's finding);
 *  - search: /search/tracks;
 *  - stream: the track's `media.transcodings`, progressive MP3 first (HLS needs a player Chromium does
 *    not have), resolved with client_id + track_authorization into the final URL;
 *  - Go+ previews (policy SNIP) and region blocks (BLOCK) are left out: they would play 30 seconds or
 *    nothing at all.
 *
 * SoundCloud sends no CORS headers, so this works in the installed apps (Windows, Android), not in a
 * browser. In Iran SoundCloud is filtered as well: the Windows app's "No VPN" proxy treats its hosts the
 * same way as YouTube's.
 */

const API = 'https://api-v2.soundcloud.com';
const ID_KEY = 'sc:client-id';
const FRESH_MS = 5 * 60 * 1000;

type Json = Record<string, any>;

let idPromise: Promise<string> | null = null;

function savedId(): { id: string; at: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(ID_KEY) || 'null');
    return v && typeof v.id === 'string' ? v : null;
  } catch {
    return null;
  }
}

async function readClientId(): Promise<string> {
  const home = await nativeGet('https://soundcloud.com/');
  if (home.status !== 200) throw new Error(`SoundCloud is not reachable (${home.status})`);
  const scripts = [...home.body.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
  for (const src of scripts) {
    const js = await nativeGet(src).catch(() => null);
    const m = js && /client_id\s*:\s*"([a-zA-Z0-9]{32})"/.exec(js.body);
    if (m) {
      localStorage.setItem(ID_KEY, JSON.stringify({ id: m[1], at: Date.now() }));
      return m[1];
    }
  }
  throw new Error('SoundCloud: could not find its client id');
}

function clientId(fresh = false): Promise<string> {
  const saved = savedId();
  if (!fresh && saved) return Promise.resolve(saved.id);
  if (fresh && saved && Date.now() - saved.at < FRESH_MS) return Promise.resolve(saved.id);
  idPromise ??= readClientId().finally(() => {
    idPromise = null;
  });
  return idPromise;
}

/** A GET on api-v2 (or a transcoding URL), with the client id; one re-read of the id on 401 / 403. */
async function api<T = Json>(url: string, params: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = await clientId(attempt > 0);
    const full = `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams({ ...params, client_id: id })}`;
    const res = await nativeGet(full);
    if ((res.status === 401 || res.status === 403) && attempt === 0) continue;
    if (res.status === 401 || res.status === 403) throw new Error('SoundCloud refused this connection. Try another VPN server, or the Windows app’s No VPN mode.');
    if (res.status < 200 || res.status >= 300) throw new Error(`SoundCloud error ${res.status}`);
    return JSON.parse(res.body) as T;
  }
  throw new Error('SoundCloud error');
}

const playable = (t: Json) =>
  t && t.kind === 'track' && t.policy !== 'SNIP' && t.policy !== 'BLOCK' && t.streamable !== false && Array.isArray(t.media?.transcodings) && t.media.transcodings.length > 0;

/** Bigger cover: SoundCloud serves …-large.jpg (100px) by default. */
const bigArt = (u: unknown) => (typeof u === 'string' ? u.replace('-large.', '-t500x500.') : undefined);

export const soundcloudSourceKind: SourceKindInfo = {
  kind: 'soundcloud',
  label: 'SoundCloud',
  description: 'Full-length songs from SoundCloud, a lot of Persian rap and independent music among them. Windows and Android app only.',
  fields: [],
  factory: (config) => {
    const toTrack = (t: Json): Track => ({
      id: `${config.id}:${t.id}`,
      sourceId: config.id,
      sourceTrackId: String(t.id),
      title: String(t.title ?? '').trim() || 'Untitled',
      artist: String(t.publisher_metadata?.artist || t.user?.username || 'Unknown artist').trim(),
      album: t.publisher_metadata?.album_title || undefined,
      duration: typeof t.duration === 'number' ? Math.round(t.duration / 1000) : undefined,
      isrc: t.publisher_metadata?.isrc || undefined,
      artworkKey: bigArt(t.artwork_url) ?? bigArt(t.user?.avatar_url),
      offline: false,
      addedAt: Date.now(),
      extra: { genre: t.genre || undefined, popularity: t.playback_count ?? 0, permalink: t.permalink_url },
    });

    const search = async (query: string, limit = 30): Promise<Track[]> => {
      if (!canGetWithoutCors()) return [];
      const j = await api<{ collection?: Json[] }>(`${API}/search/tracks`, { q: query, limit: String(Math.min(limit, 50)), offset: '0' });
      return (j.collection ?? []).filter(playable).map(toTrack);
    };

    return {
      id: config.id,
      name: config.name,
      kind: 'soundcloud',
      capabilities: { search: true, download: false },

      search,

      async match(meta) {
        const results = await search(`${meta.artist} ${meta.title}`.trim(), 10);
        return bestMatch(meta, results);
      },

      async getStreamUrl(track) {
        // read the track again: transcodings and track_authorization are not kept in the library
        const t = await api(`${API}/tracks/${encodeURIComponent(track.sourceTrackId)}`);
        if (!playable(t)) throw new Error('SoundCloud: this song is a preview only or not available here');
        const list = t.media.transcodings as Json[];
        const pick =
          list.find((x) => x.format?.protocol === 'progressive') ??
          list.find((x) => x.format?.protocol === 'hls' && String(x.format?.mime_type).startsWith('audio/mpeg')) ??
          list[0];
        const res = await api<{ url?: string }>(pick.url, t.track_authorization ? { track_authorization: t.track_authorization } : {});
        if (!res.url) throw new Error('SoundCloud: no stream for this song');
        return res.url;
      },
    };
  },
};
