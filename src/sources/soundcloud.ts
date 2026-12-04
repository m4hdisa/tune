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
 *  - stream: the track's `media.transcodings`, each kind tried in turn (see streamOrder), resolved with
 *    client_id + track_authorization into the final URL; HLS plays through hls.js (player.ts);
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

/** Tracks as search returned them (transcodings and track_authorization included), by id. */
const seen = new Map<string, Json>();
function remember(t: Json) {
  if (seen.size > 600) seen.clear();
  seen.set(String(t.id), t);
}

/**
 * Stream kinds in the order they are tried. SoundCloud has been retiring its progressive MP3 streams:
 * the entry can still be listed while its URL answers 404 (seen 2026-12-05), so every kind gets its
 * turn. HLS plays through hls.js in the player. Encrypted HLS (Go+, DRM) is never used.
 */
function streamOrder(list: Json[]): Json[] {
  const rank = (x: Json) => {
    const proto = String(x.format?.protocol ?? '');
    const mime = String(x.format?.mime_type ?? '');
    if (proto === 'progressive') return 0;
    if (proto !== 'hls') return 9; // encrypted-hls and anything new
    if (mime.startsWith('audio/mpeg')) return 1;
    if (mime.includes('mp4')) return 2;
    return 3;
  };
  return list.filter((x) => typeof x?.url === 'string' && rank(x) < 9).sort((a, b) => rank(a) - rank(b));
}

/** The first transcoding that resolves to a URL, or null when none of them does. */
async function streamOf(t: Json): Promise<string | null> {
  const auth: Record<string, string> = t.track_authorization ? { track_authorization: String(t.track_authorization) } : {};
  for (const tc of streamOrder(t.media.transcodings)) {
    try {
      const res = await api<{ url?: string }>(tc.url, auth);
      if (res.url) return res.url;
    } catch (e) {
      // 404 = that kind is gone for this song; a refused connection will not get better on the next kind
      if (/refused/.test(String(e))) throw e;
    }
  }
  return null;
}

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
      const list = (j.collection ?? []).filter(playable);
      list.forEach(remember);
      return list.map(toTrack);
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
        const id = track.sourceTrackId;
        // straight from the search that showed it (no extra request); else read it again, since
        // transcodings and track_authorization are not kept in the library
        const fresh = async () => {
          const list = await api<Json[]>(`${API}/tracks`, { ids: id });
          const t = Array.isArray(list) ? list.find((x) => String(x?.id) === id) : null;
          if (t) remember(t);
          return t ?? null;
        };
        let t = seen.get(id) ?? (await fresh());
        if (!t || !playable(t)) throw new Error('SoundCloud: this song is a preview only or not available here');
        let url = await streamOf(t);
        if (!url && seen.get(id) === t) {
          // the authorization from search may have run out: once more with the track read again
          t = await fresh();
          url = t && playable(t) ? await streamOf(t) : null;
        }
        if (!url) throw new Error('SoundCloud: none of its streams for this song answered');
        return url;
      },
    };
  },
};
