import { bestMatch } from '../lib/match';
import { settingsStore } from '../lib/settings';
import type { SearchEntity, Track } from '../lib/types';
import { canGetWithoutCors, nativeGet } from './nativeGet';
import type { SourceKindInfo } from './types';
import type { YtArtistShelf, YtListing } from './youtube';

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

/**
 * Songs that play in full here. Left out: Go+ previews (SNIP), region blocks (BLOCK), and songs whose
 * every stream is encrypted (DRM; big-label releases such as Tory Lanez's "The Color Violet", measured
 * 2026-12-05: six transcodings, all cbc/ctr-encrypted-hls), which only SoundCloud's own player can open.
 */
const playable = (t: Json) =>
  t &&
  t.kind === 'track' &&
  t.policy !== 'SNIP' &&
  t.policy !== 'BLOCK' &&
  t.streamable !== false &&
  Array.isArray(t.media?.transcodings) &&
  streamOrder(t.media.transcodings).length > 0;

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

/** A SoundCloud track as the app's Track; `extra.scUserId` leads to the artist's page (/sc/user/…). */
function scTrack(t: Json, sid: string): Track {
  return {
    id: `${sid}:${t.id}`,
    sourceId: sid,
    sourceTrackId: String(t.id),
    title: String(t.title ?? '').trim() || 'Untitled',
    artist: String(t.publisher_metadata?.artist || t.user?.username || 'Unknown artist').trim(),
    album: t.publisher_metadata?.album_title || undefined,
    duration: typeof t.duration === 'number' ? Math.round(t.duration / 1000) : undefined,
    isrc: t.publisher_metadata?.isrc || undefined,
    artworkKey: bigArt(t.artwork_url) ?? bigArt(t.user?.avatar_url),
    offline: false,
    addedAt: Date.now(),
    extra: {
      genre: t.genre || undefined,
      popularity: t.playback_count ?? 0,
      permalink: t.permalink_url,
      scUserId: t.user?.id != null ? String(t.user.id) : undefined,
      scUser: t.user?.username || undefined,
    },
  };
}

/* ───────────────────────── artist and album pages ───────────────────────── */

/** The configured SoundCloud source's id (tracks carry it), or null when SoundCloud is switched off. */
export function soundcloudSourceId(): string | null {
  return settingsStore.get().sources.find((s) => s.kind === 'soundcloud' && s.enabled)?.id ?? null;
}

/** Whether SoundCloud pages can load here: the source is on and this is the Windows or Android app. */
export const soundcloudAvailable = () => !!soundcloudSourceId() && canGetWithoutCors();

const userName = (u: Json) => String(u?.username || u?.full_name || 'Artist').trim();

function userEntity(u: Json): SearchEntity {
  const followers = Number(u.followers_count) || 0;
  return {
    kind: 'artist',
    sourceId: 'soundcloud',
    title: userName(u),
    subtitle: followers ? `SoundCloud · ${compact(followers)} followers` : 'SoundCloud artist',
    artwork: bigArt(u.avatar_url),
    path: `/sc/user/${u.id}`,
  };
}

function setEntity(p: Json): SearchEntity {
  const year = typeof p.release_date === 'string' ? p.release_date.slice(0, 4) : typeof p.display_date === 'string' ? p.display_date.slice(0, 4) : '';
  const kind = p.set_type === 'album' ? 'Album' : p.set_type === 'ep' ? 'EP' : p.set_type === 'single' ? 'Single' : 'Playlist';
  return {
    kind: 'playlist',
    sourceId: 'soundcloud',
    title: String(p.title ?? 'Untitled').trim(),
    subtitle: [kind, year, p.track_count ? `${p.track_count} songs` : ''].filter(Boolean).join(' · '),
    artwork: bigArt(p.artwork_url) ?? bigArt(p.tracks?.[0]?.artwork_url) ?? bigArt(p.user?.avatar_url),
    path: `/sc/playlist/${p.id}`,
  };
}

const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));

/** api-v2 lists come as { collection: [...] }. */
const collection = async (url: string, params: Record<string, string> = {}) =>
  (await api<{ collection?: Json[] }>(url, params).catch(() => ({ collection: [] as Json[] }))).collection ?? [];

/** Full track objects for ids (playlists hand back only ids after their first few songs), in the order asked. */
async function tracksByIds(ids: string[]): Promise<Json[]> {
  const out = new Map<string, Json>();
  for (let i = 0; i < ids.length; i += 50) {
    const list = await api<Json[]>(`${API}/tracks`, { ids: ids.slice(i, i + 50).join(',') }).catch(() => [] as Json[]);
    for (const t of Array.isArray(list) ? list : []) out.set(String(t.id), t);
  }
  return ids.map((id) => out.get(id)).filter((t): t is Json => !!t);
}

function playableTracks(list: Json[], sid: string): Track[] {
  const ok = list.filter(playable);
  ok.forEach(remember);
  return ok.map((t) => scTrack(t, sid));
}

/**
 * A SoundCloud artist's page in the same shape as a YouTube artist page: popular songs, albums,
 * singles & EPs, playlists, related artists, then all their tracks.
 */
export async function fetchScUser(userId: string): Promise<YtListing> {
  const sid = soundcloudSourceId() ?? 'soundcloud';
  const base = `${API}/users/${encodeURIComponent(userId)}`;
  const [user, top, uploads, albums, lists, related] = await Promise.all([
    api<Json>(base),
    collection(`${base}/toptracks`, { limit: '20' }),
    collection(`${base}/tracks`, { limit: '80' }),
    collection(`${base}/albums`, { limit: '30' }),
    collection(`${base}/playlists_without_albums`, { limit: '20' }),
    collection(`${base}/relatedartists`, { limit: '12' }),
  ]);
  const shelves: YtArtistShelf[] = [];
  const popular = playableTracks(top, sid);
  if (popular.length) shelves.push({ title: 'Popular', kind: 'songs', tracks: popular });
  const full = albums.filter((p) => p.set_type !== 'single' && p.set_type !== 'ep');
  const small = albums.filter((p) => p.set_type === 'single' || p.set_type === 'ep');
  if (full.length) shelves.push({ title: 'Albums', kind: 'albums', entities: full.map(setEntity) });
  if (small.length) shelves.push({ title: 'Singles & EPs', kind: 'singles', entities: small.map(setEntity) });
  if (lists.length) shelves.push({ title: 'Playlists', kind: 'playlists', entities: lists.map(setEntity) });
  if (related.length) shelves.push({ title: 'Fans also like', kind: 'artists', entities: related.map(userEntity) });
  return {
    title: userName(user),
    description: typeof user.description === 'string' ? user.description : undefined,
    artwork: bigArt(user.avatar_url),
    tracks: playableTracks(uploads, sid),
    shelves,
  };
}

/** An album or playlist with all its songs. */
export async function fetchScPlaylist(id: string): Promise<YtListing & { by?: SearchEntity }> {
  const sid = soundcloudSourceId() ?? 'soundcloud';
  const p = await api<Json>(`${API}/playlists/${encodeURIComponent(id)}`);
  const items: Json[] = Array.isArray(p.tracks) ? p.tracks : [];
  const missing = items.filter((t) => !t.media).map((t) => String(t.id));
  const filled = missing.length ? new Map((await tracksByIds(missing)).map((t) => [String(t.id), t])) : new Map<string, Json>();
  const all = items.map((t) => (t.media ? t : filled.get(String(t.id)))).filter((t): t is Json => !!t);
  const e = setEntity(p);
  return {
    title: e.title,
    description: [e.subtitle, typeof p.description === 'string' ? p.description : ''].filter(Boolean).join('\n'),
    artwork: e.artwork,
    tracks: playableTracks(all, sid),
    by: p.user ? userEntity(p.user) : undefined,
  };
}

/** What a pasted SoundCloud link is, for Import. */
export function isSoundcloudLink(text: string): boolean {
  try {
    const u = new URL(text.trim());
    return /(^|\.)soundcloud\.com$/i.test(u.hostname) && u.pathname.length > 1;
  } catch {
    return false;
  }
}

/** Every page of an api-v2 list (next_href), up to `max` items. */
async function allPages(url: string, params: Record<string, string>, max: number, onProgress?: (n: number) => void): Promise<Json[]> {
  const out: Json[] = [];
  let next: string | null = url;
  let first = true;
  while (next && out.length < max) {
    const page: { collection?: Json[]; next_href?: string | null } = await api(next, first ? params : {});
    first = false;
    out.push(...(page.collection ?? []));
    onProgress?.(out.length);
    next = page.next_href ?? null;
  }
  return out.slice(0, max);
}

/**
 * A SoundCloud link as a playlist to save: a playlist or album (…/sets/…), someone's likes (…/likes),
 * an artist (all their tracks) or one song. Short links (on.soundcloud.com/…) are followed first.
 * `ref` is what makes importing the same link again update the saved copy.
 */
export async function readScLink(
  link: string,
  onProgress?: (n: number) => void,
): Promise<{ ref: string; title: string; tracks: Track[]; artwork?: string; description?: string }> {
  const sid = soundcloudSourceId() ?? 'soundcloud';
  let url = new URL(link.trim());
  if (/^on\.soundcloud\.com$/i.test(url.hostname)) {
    // the short link's page is the real one (redirects are followed): its canonical link says where
    const page = await nativeGet(url.href);
    const canonical = /<link[^>]+rel="canonical"[^>]+href="([^"]+)"/.exec(page.body)?.[1];
    if (!canonical) throw new Error('Could not open this SoundCloud short link.');
    url = new URL(canonical);
  }
  url.search = '';
  url.hash = '';
  const path = url.pathname.replace(/\/+$/, '');
  const likes = /\/likes$/.test(path);
  const target = likes ? `https://soundcloud.com${path.replace(/\/likes$/, '')}` : `https://soundcloud.com${path}`;
  const found = await api<Json>(`${API}/resolve`, { url: target }).catch(() => null);
  if (!found?.kind) throw new Error('SoundCloud does not know this link (private, removed, or mistyped).');

  if (found.kind === 'playlist' || found.kind === 'system-playlist') {
    const p = await fetchScPlaylist(String(found.id));
    return { ref: `playlist:${found.id}`, title: p.title, tracks: p.tracks, artwork: p.artwork, description: p.description };
  }
  if (found.kind === 'track') {
    const tracks = playableTracks([found], sid);
    return { ref: `track:${found.id}`, title: String(found.title ?? 'SoundCloud song'), tracks, artwork: bigArt(found.artwork_url) };
  }
  if (found.kind === 'user') {
    const name = userName(found);
    if (likes) {
      const items = await allPages(`${API}/users/${found.id}/likes`, { limit: '200' }, 2000, onProgress);
      const liked = items.map((x) => x.track).filter(Boolean) as Json[];
      const missing = liked.filter((t) => !t.media).map((t) => String(t.id));
      const filled = missing.length ? new Map((await tracksByIds(missing)).map((t) => [String(t.id), t])) : new Map<string, Json>();
      const full = liked.map((t) => (t.media ? t : filled.get(String(t.id)))).filter((t): t is Json => !!t);
      return { ref: `likes:${found.id}`, title: `${name}’s likes`, tracks: playableTracks(full, sid), artwork: bigArt(found.avatar_url) };
    }
    const items = await allPages(`${API}/users/${found.id}/tracks`, { limit: '200' }, 2000, onProgress);
    return { ref: `user:${found.id}`, title: name, tracks: playableTracks(items, sid), artwork: bigArt(found.avatar_url), description: typeof found.description === 'string' ? found.description : undefined };
  }
  throw new Error(`This SoundCloud link is a ${found.kind}, which cannot be imported.`);
}

/** The SoundCloud account that is clearly this artist (same name), for a link from their YouTube page. */
export async function findScArtist(name: string): Promise<SearchEntity | null> {
  const want = name.replace(/\s*-\s*Topic$/i, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (!want) return null;
  const users = await collection(`${API}/search/users`, { q: name, limit: '8' });
  const same = users.filter((u) => [u.username, u.full_name, u.permalink].some((x) => typeof x === 'string' && x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === want));
  const best = same.sort((a, b) => (Number(b.followers_count) || 0) - (Number(a.followers_count) || 0))[0];
  return best && (Number(best.track_count) || 0) > 0 ? userEntity(best) : null;
}

export const soundcloudSourceKind: SourceKindInfo = {
  kind: 'soundcloud',
  label: 'SoundCloud',
  description: 'Full-length songs from SoundCloud, a lot of Persian rap and independent music among them. Windows and Android app only.',
  fields: [],
  factory: (config) => {
    const toTrack = (t: Json) => scTrack(t, config.id);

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

      /** Songs like this one, SoundCloud's own "related tracks" (Up next's radio for SoundCloud songs). */
      async related(track) {
        if (!canGetWithoutCors()) return [];
        let id = track.sourceId === config.id ? track.sourceTrackId : null;
        if (!id) id = (await search(`${track.artist} ${track.title}`.trim(), 5))[0]?.sourceTrackId ?? null;
        if (!id) return [];
        const list = await collection(`${API}/tracks/${encodeURIComponent(id)}/related`, { limit: '30' });
        return playableTracks(list, config.id).filter((t) => t.sourceTrackId !== id);
      },

      async searchEntities(query, limit = 8) {
        if (!canGetWithoutCors()) return [];
        const [users, albums] = await Promise.all([
          collection(`${API}/search/users`, { q: query, limit: String(Math.min(limit, 10)) }),
          collection(`${API}/search/albums`, { q: query, limit: '6' }),
        ]);
        // artists with songs of their own first (most accounts only listen)
        const artists = users.filter((u) => (Number(u.track_count) || 0) > 0).map(userEntity);
        return [...artists.slice(0, 5), ...albums.filter((a) => (Number(a.track_count) || 0) > 0).map(setEntity).slice(0, 4)];
      },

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
        if (!t || !playable(t)) throw new Error('SoundCloud: this song is a preview only, copy-protected, or not available here');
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
