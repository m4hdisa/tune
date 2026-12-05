import { parseVideoTitle } from '../import/youtube';
import { errorText } from '../lib/toast';
import { bestMatch } from '../lib/match';
import { isCapacitorApp } from '../lib/platform';
import type { SearchEntity, Track, TrackMeta } from '../lib/types';
import type { BrowseShelf, MusicSource, SourceKindInfo } from './types';
import { nativeGetBlob, ytRequest } from './yt/transport';

/**
 * YouTube as a music source: search, stream resolve and (in the installed
 * app) offline downloads — all spoken straight to InnerTube from this device
 * through the transport in `yt/transport.ts`. No API key, no server of ours.
 *
 * Stream resolve uses the client-tier table measured on 2026-11-28 in
 * yt-audio/worker/src/clients.js: WEB/ANDROID/IOS only hand out SABR URLs we
 * cannot decipher in a browser, while the clients below return direct urls.
 * The first tier that yields a usable url wins; LOGIN_REQUIRED ("not a bot")
 * on one tier simply moves on to the next.
 */

type Json = Record<string, any>;

/* ───────────────────────── clients ───────────────────────── */

interface Tier {
  id: string;
  client: Json;
}

const TIERS: Tier[] = [
  // Order measured 2026-12-05 (5 videos): IOS_PRODUCER's and ANDROID's stream urls played for all of
  // them; VISIONOS's and ANDROID_VR's answered the player but their urls failed to load for 4 of 5
  // ("no supported source"). A client whose url fails to play is moved to the back (dropStream).
  {
    id: 'ios_producer',
    client: {
      clientName: 'IOS_PRODUCER',
      clientVersion: '0.147.945',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '18.3.2.22D82',
      hl: 'en',
      gl: 'US',
    },
  },
  {
    id: 'android',
    client: { clientName: 'ANDROID', clientVersion: '21.26.364', androidSdkVersion: 30, osName: 'Android', osVersion: '11', hl: 'en', gl: 'US' },
  },
  {
    id: 'visionos',
    client: {
      clientName: 'VISIONOS',
      clientVersion: '1.02',
      deviceMake: 'Apple',
      deviceModel: 'RealityDevice17,1',
      osName: 'visionOS',
      osVersion: '26.5.23O471',
      hl: 'en',
      gl: 'US',
    },
  },
  {
    id: 'android_vr',
    client: {
      clientName: 'ANDROID_VR',
      clientVersion: '1.65.10',
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      androidSdkVersion: 32,
      osName: 'Android',
      osVersion: '12L',
      hl: 'en',
      gl: 'US',
    },
  },
  // IOS was dropped on 2026-12-04: it now only returns SABR streams (no direct url) for every video,
  // so it only added one more request while YouTube was already suspicious.
];

/**
 * The tiers that still answered OK with no visitor id at all (measured 2026-12-04, 4 videos: VISIONOS and
 * ANDROID_VR said LOGIN_REQUIRED, these two did not). Used once when the visitor id itself is refused.
 */
const NO_VISITOR_TIERS = TIERS.filter((t) => t.id === 'ios_producer' || t.id === 'android');

/** The client used for search / browse (not restricted the way `player` is). */
const WEB_CLIENT = { clientName: 'WEB', clientVersion: '2.20260708.00.00', hl: 'en', gl: 'US' };

/** 140 = AAC/m4a (most compatible), 251 = Opus (better), 139 = low AAC. */
const AUDIO_ITAGS = [140, 251, 139];
const MUXED_ITAG = 18; // audio+video together, only ANDROID hands it out

/** Videos tab of a channel page — measured default, used when the tab endpoint is missing. */
const VIDEOS_TAB_PARAMS = 'EgZ2aWRlb3PyBgQKAjoA';

/* ───────────────────────── small parsers ───────────────────────── */

function walk(o: any, fn: (v: any) => void): void {
  if (!o || typeof o !== 'object') return;
  fn(o);
  for (const k of Object.keys(o)) walk(o[k], fn);
}

/** Text out of the many shapes InnerTube uses: plain string, {simpleText}, {runs}, {content}. */
function text(x: any): string | null {
  if (!x) return null;
  if (typeof x === 'string') return x;
  if (typeof x.simpleText === 'string') return x.simpleText;
  if (Array.isArray(x.runs)) return x.runs.map((r: any) => r?.text ?? '').join('') || null;
  if (typeof x.content === 'string') return x.content;
  return null;
}

/** "3:34" / "1:02:03" → seconds. */
function clock(s: string | null | undefined): number | undefined {
  if (!s || !/^\d+(:\d+)+$/.test(s.trim())) return undefined;
  return s.trim().split(':').reduce((acc, n) => acc * 60 + Number(n), 0);
}

/** "1,842,294,053 views" / "1.8B views" → number. */
function views(raw: string | null | undefined): number {
  if (!raw) return 0;
  const m = /([\d.,]+)\s*([KMB])?/i.exec(raw);
  if (!m) return 0;
  const n = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return 0;
  const table: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };
  return Math.round(n * (table[(m[2] ?? '').toUpperCase()] ?? 1));
}

function lastThumb(thumbs: any): string | undefined {
  return Array.isArray(thumbs) && thumbs.length ? thumbs[thumbs.length - 1]?.url : undefined;
}

const thumb = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

/* ───────────────────────── search (YouTube Music) ───────────────────────── */

type YtFilter = 'songs' | 'artists' | 'playlists';

/**
 * Filter params measured live on 2026-12-01 (same encoding ytmusicapi uses).
 * Without them YouTube Music only answers a mixed "Top" shelf full of
 * profiles and podcasts; with them we get a clean Songs / Artists /
 * Community playlists shelf — music and playlists only, no random videos.
 */
const FILTER_PARAMS: Record<YtFilter, string> = {
  songs: 'EgWKAQIIAWoMEA4QChADEAQQCRAF',
  artists: 'EgWKAQIgAWoMEA4QChADEAQQCRAF',
  playlists: 'Eg-KAQwIABAAGAAgACgBMABqChAEEAMQCRAFEAo%3D',
};

/**
 * YouTube Music client (WEB_REMIX). clientVersion must be built from today's
 * date — ytmusicapi does the same; a stale version silently degrades the
 * results into junk (measured 2026-12-01: old version → profile/podcast noise).
 * No extra headers are needed, so the sandboxed-iframe transport can send it.
 */
function ytmClient() {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return { clientName: 'WEB_REMIX', clientVersion: `1.${day}.01.00`, hl: 'en', gl: 'US' };
}

const searchCache = new Map<string, { at: number; json: Json }>();
const searchInflight = new Map<string, Promise<Json>>();

/** InnerTube request, cached 15s and de-duplicated per `key`. */
function cachedJson(key: string, make: () => Promise<Json>): Promise<Json> {
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < 15000) return Promise.resolve(cached.json);
  const inflight = searchInflight.get(key);
  if (inflight) return inflight;
  const p = make().then((json) => {
    searchCache.set(key, { at: Date.now(), json });
    return json;
  });
  searchInflight.set(key, p);
  const clear = () => {
    if (searchInflight.get(key) === p) searchInflight.delete(key);
  };
  p.then(clear, clear);
  return p;
}

/** YouTube Music search, cached 15s and de-duplicated per `filter|query`. */
function ytmSearch(query: string, filter: YtFilter | 'default'): Promise<Json> {
  const body: Json = { context: { client: ytmClient() }, query };
  if (filter !== 'default') body.params = FILTER_PARAMS[filter];
  return cachedJson(`ytm:${filter}|${query}`, () => ytRequest<Json>('search', body));
}

/**
 * Plain www.youtube.com search (WEB client) — the songs path, since the
 * YTMusic Songs filter is region-gated. Shared with `collectEntities` through
 * the cache: the Search page fires both for the same query.
 */
function wwwSearch(query: string): Promise<Json> {
  return cachedJson(`www|${query}`, () => ytRequest<Json>('search', { context: { client: WEB_CLIENT }, query }));
}

/** The next page of a www search, fetched with the page's continuation token. */
function wwwSearchContinuation(token: string): Promise<Json> {
  return cachedJson(`wcont|${token}`, () => ytRequest<Json>('search', { context: { client: WEB_CLIENT }, continuation: token }));
}

/** Every `musicResponsiveListItemRenderer` in the response, in order. */
function musicItems(root: Json | null): Json[] {
  const out: Json[] = [];
  if (!root) return out;
  walk(root, (o) => {
    if (o?.musicResponsiveListItemRenderer && typeof o.musicResponsiveListItemRenderer === 'object') out.push(o.musicResponsiveListItemRenderer);
  });
  return out;
}

const colRuns = (it: Json, i: number): Json[] => it?.flexColumns?.[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
const colText = (it: Json, i: number) => colRuns(it, i).map((r) => String(r?.text ?? '')).join('');

function itemArtwork(it: Json): string | undefined {
  return lastThumb(it?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
}

/** The play button hanging off the thumbnail overlay. */
function itemOverlayEndpoint(it: Json): Json | null {
  return it?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint ?? null;
}

/** First `UC…` channel id anywhere in the item (artist rows carry it on the item itself). */
function itemChannelId(it: Json): string | null {
  let id: string | null = null;
  const scan = (o: any) => {
    if (id || !o || typeof o !== 'object') return;
    if (typeof o.browseEndpoint?.browseId === 'string' && o.browseEndpoint.browseId.startsWith('UC')) id = o.browseEndpoint.browseId;
    else for (const k of Object.keys(o)) scan(o[k]);
  };
  scan(it);
  return id;
}

/**
 * A Songs-shelf row → Track. Shape measured 2026-12-01:
 *   col0: title (+ watchEndpoint.videoId)
 *   col1: "Artist [& Artist2] • Album • 3:34"
 *   col2: "2B plays"
 */
function songToTrack(it: Json, sid: string): Track | null {
  const runs0 = colRuns(it, 0);
  const title = runs0.map((r) => String(r?.text ?? '')).join('').trim();
  const videoId =
    runs0.find((r) => r?.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint.watchEndpoint.videoId ??
    itemOverlayEndpoint(it)?.watchEndpoint?.videoId ??
    // playlist rows carry the id outside the runs (and greyed-out rows have no play endpoint)
    (typeof it?.playlistItemData?.videoId === 'string' ? it.playlistItemData.videoId : undefined);
  if (!title || typeof videoId !== 'string') return null;

  let album: string | undefined;
  let duration: number | undefined;
  const artistRuns: Json[] = [];
  let pastArtist = false;
  for (const r of colRuns(it, 1)) {
    const b = r?.navigationEndpoint?.browseEndpoint?.browseId;
    const t = String(r?.text ?? '');
    const secs = clock(t);
    if (!pastArtist) {
      if (typeof b === 'string' && b.startsWith('MPRE')) {
        album = t;
        pastArtist = true;
        continue;
      }
      if (secs !== undefined) {
        duration = secs;
        pastArtist = true;
        continue;
      }
      artistRuns.push(r);
    } else {
      if (duration === undefined && secs !== undefined) duration = secs;
      if (album === undefined && typeof b === 'string' && b.startsWith('MPRE')) album = t;
    }
  }
  const artist = artistRuns
    .map((r) => String(r?.text ?? ''))
    .join('')
    .replace(/\s*[•|]\s*$/, '')
    .replace(/\s*-\s*Topic$/i, '') // playlist rows name the auto-generated "- Topic" channel
    .trim();
  const channelId = artistRuns.map((r) => r?.navigationEndpoint?.browseEndpoint?.browseId).find((b) => typeof b === 'string' && b.startsWith('UC')) ?? null;
  // playlist rows put the length in a fixed column instead of the text columns
  if (duration === undefined) duration = clock(text(it?.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text));

  return {
    id: `${sid}:${videoId}`,
    sourceId: sid,
    sourceTrackId: videoId,
    title,
    artist: artist || 'Unknown artist',
    album,
    duration,
    artworkKey: thumb(videoId),
    offline: false,
    addedAt: Date.now(),
    extra: {
      ytVideoId: videoId,
      channelId,
      popularity: views(colText(it, 2)),
      // YouTube Music greys rows it has already marked unplayable (region
      // block / removal) — remember so the row shows as disabled instead of
      // failing on click.
      ...(it.musicItemRendererDisplayPolicy === 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT' ? { blocked: true } : {}),
    },
  };
}

/** First metadata row of a lockup = byline (channel name for playlists/videos). */
function mdByline(md: Json | null | undefined): string {
  const parts = md?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p: any) => text(p?.text) ?? '').filter(Boolean).join(' ');
}

/** Drop bylines that are really stats ("1.8B views", "Premiered 2 days ago"). */
function cleanByline(s: string): string {
  const t = s.trim();
  if (!t || /^\d/.test(t)) return '';
  if (/(view|watching|listen|subscri|ago\s*$)/i.test(t)) return '';
  return t;
}

function mdChannelId(md: Json | null | undefined): string | null {
  let id: string | null = null;
  walk(md, (o) => {
    if (id) return;
    const b = o?.browseEndpoint?.browseId;
    if (typeof b === 'string' && b.startsWith('UC')) id = b;
  });
  return id;
}

function mdViews(md: Json | null | undefined): number {
  const rows = md?.metadata?.contentMetadataViewModel?.metadataRows;
  if (!Array.isArray(rows)) return 0;
  for (const row of rows) {
    for (const part of row?.metadataParts ?? []) {
      const t = text(part?.text);
      if (t && /view/i.test(t)) return views(t);
    }
  }
  return 0;
}

/** Duration badge on the thumbnail ("3:37"). */
function lockupDuration(l: Json): number | undefined {
  const overlays = l?.contentImage?.thumbnailViewModel?.overlays;
  if (!Array.isArray(overlays)) return undefined;
  for (const ov of overlays) {
    for (const b of ov?.thumbnailBottomOverlayViewModel?.badges ?? []) {
      const t = text(b?.thumbnailBadgeViewModel?.text);
      if (t) {
        const secs = clock(t);
        if (secs !== undefined) return secs;
      }
    }
  }
  return undefined;
}

function lockupToTrack(l: Json, sid: string, fallbackArtist: string): Track | null {
  if (l?.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
  const videoId = typeof l.contentId === 'string' ? l.contentId : null;
  const md = l.metadata?.lockupMetadataViewModel;
  const rawTitle = text(md?.title);
  if (!videoId || !rawTitle) return null;
  const byline = cleanByline(mdByline(md)) || fallbackArtist;
  const { artist, title } = parseVideoTitle(rawTitle, byline);
  return {
    id: `${sid}:${videoId}`,
    sourceId: sid,
    sourceTrackId: videoId,
    title,
    artist,
    duration: lockupDuration(l),
    artworkKey: thumb(videoId),
    offline: false,
    addedAt: Date.now(),
    extra: { ytVideoId: videoId, channelId: mdChannelId(md), popularity: mdViews(md) },
  };
}

function lockupTracks(root: Json, sid: string, fallbackArtist: string): Track[] {
  const out: Track[] = [];
  const seen = new Set<string>();
  walk(root, (o) => {
    const l = o?.lockupViewModel;
    if (!l || typeof l !== 'object') return;
    const t = lockupToTrack(l, sid, fallbackArtist);
    if (t && !seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  });
  return out;
}

/* ───────────────────────── search (plain www) ───────────────────────── */

const musicVerdicts = new Map<string, boolean>();
const VERDICT_CAP = 600;

/**
 * Is this video in YouTube's "Music" category? Asked through `player`:
 * `microformat.playerMicroformatRenderer.category` is present even when the
 * video is UNPLAYABLE for the WEB client (measured 2026-12-02: missing 0/28).
 * Returns null when YouTube would not say (the "not a bot?" answer carries no
 * microformat, and VPN addresses get it often): callers decide what unknown
 * means. These used to count as music, which let tutorials and vlogs into
 * search on VPN connections.
 */
async function isMusicVideo(videoId: string): Promise<boolean | null> {
  const hit = musicVerdicts.get(videoId);
  if (hit !== undefined) return hit;
  try {
    const visitor = await visitorData();
    const j = await ytRequest<Json>('player', {
      context: { client: visitor ? { ...WEB_CLIENT, visitorData: visitor } : WEB_CLIENT },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    });
    const cat = j?.microformat?.playerMicroformatRenderer?.category;
    if (typeof cat !== 'string') return null;
    if (musicVerdicts.size >= VERDICT_CAP) musicVerdicts.clear();
    musicVerdicts.set(videoId, cat === 'Music');
    return cat === 'Music';
  } catch {
    return null;
  }
}

/** A new visitor id, at most once a minute (search uses it when YouTube stops answering). */
let lastFreshVisitor = 0;
async function freshVisitorOnce(): Promise<boolean> {
  if (Date.now() - lastFreshVisitor < 60_000) return false;
  lastFreshVisitor = Date.now();
  return !!(await visitorData(true));
}

/** `fn` over `items`, at most `n` at a time (a burst of `player` calls is what sets off the bot check). */
async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/**
 * Music for sure without asking: the uploader is an official artist channel (the music-note badge), an
 * auto-generated "- Topic" channel, or VEVO. These skip the `player` check.
 */
function surelyMusic(v: Json): boolean {
  if ((v.ownerBadges ?? []).some((b: Json) => b?.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_VERIFIED_ARTIST')) return true;
  const owner = text(v.ownerText) ?? text(v.longBylineText) ?? '';
  return /-\s*Topic$/i.test(owner) || /VEVO$/i.test(owner);
}

/** Every `videoRenderer` of a search page, in document order, de-duped. */
function videoRenderers(root: Json | null): Json[] {
  const out: Json[] = [];
  const seen = new Set<string>();
  if (!root) return out;
  walk(root, (o) => {
    const v = o?.videoRenderer;
    if (v && typeof v === 'object' && typeof v.videoId === 'string' && !seen.has(v.videoId)) {
      seen.add(v.videoId);
      out.push(v);
    }
  });
  return out;
}

/** A www search `videoRenderer` → Track (title split, byline, length, views). */
function videoToTrack(v: Json, sid: string): Track | null {
  const videoId = typeof v.videoId === 'string' ? v.videoId : null;
  const rawTitle = text(v.title);
  const duration = clock(text(v.lengthText));
  if (!videoId || !rawTitle || duration === undefined) return null; // live/premiere: no length, not a track
  const runs: Json[] = Array.isArray(v.longBylineText?.runs) ? v.longBylineText.runs : [];
  let channelId: string | null = null;
  let channel = '';
  for (const r of runs) {
    const b = r?.navigationEndpoint?.browseEndpoint?.browseId;
    if (typeof b === 'string' && b.startsWith('UC')) {
      channelId = b;
      channel = String(r?.text ?? '');
      break;
    }
  }
  if (!channel) channel = runs.map((r) => String(r?.text ?? '')).join(' ').trim() || text(v.ownerText) || '';
  const { artist, title } = parseVideoTitle(rawTitle, channel);
  return {
    id: `${sid}:${videoId}`,
    sourceId: sid,
    sourceTrackId: videoId,
    title,
    artist: artist || 'Unknown artist',
    duration,
    artworkKey: thumb(videoId),
    offline: false,
    addedAt: Date.now(),
    extra: { ytVideoId: videoId, channelId, popularity: views(text(v.viewCountText) ?? text(v.shortViewCountText)) },
  };
}

const MAX_SEARCH_PAGES = 5;

/**
 * Songs path: plain www search (WEB client) with every page's videos
 * classified in parallel through `player` — Music category only, so
 * tutorials/vlogs/reviews never reach the Songs list (measured: "how to tie
 * a tie" → 0 of 56 videos pass). The next page is fetched while the current
 * one is classified so the two overlap. The YTMusic Songs shelf is merged in
 * first when the region allows it (0 rows behind the region gate elsewhere).
 */
async function searchTracks(query: string, sid: string, limit: number): Promise<Track[]> {
  const out: Track[] = [];
  const seen = new Set<string>();
  const push = (t: Track | null) => {
    if (t && !seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  };

  const ytmP = ytmSearch(query, 'songs').catch(() => null);
  const first = await wwwSearch(query);
  const ytm = await ytmP;
  if (ytm) {
    // YouTube Music's Songs filter only returns songs; long rows (audiobook chapters, hour-long mixes)
    // are the odd ones out. Region-gated: in Iran, which VPNs like WARP still report, it is empty.
    for (const it of musicItems(ytm)) {
      const t = songToTrack(it, sid);
      if (t && (t.duration ?? 0) <= 15 * 60) push(t);
    }
  }

  let page: Json | null = first;
  const used = new Set<string>();
  let pages = 0;
  while (page && pages < MAX_SEARCH_PAGES && out.length < limit) {
    const vids = videoRenderers(page);
    const token = findContinuation(page);
    const nextP =
      token && !used.has(token)
        ? wwwSearchContinuation(token)
            .then((j) => (j && !j.error ? j : null))
            .catch(() => null)
        : null;
    if (token) used.add(token);
    // music only: official artist / Topic / VEVO uploads straight away, the rest only if YouTube says
    // "Music" (unknown = left out, so a bad connection never lets tutorials and vlogs in)
    let verdicts = await mapLimit(vids, 6, async (v) => (surelyMusic(v) ? true : await isMusicVideo(v.videoId)));
    const asked = verdicts.filter((x, i) => !surelyMusic(vids[i]));
    if (asked.length >= 3 && asked.every((x) => x === null)) {
      // YouTube answered none of them: its "not a bot?" mood (often right after a blocked song made the
      // player retry). That used to empty YouTube's results as if the source were off, until it was
      // switched off and on. Once with a new visitor id; if it still will not say, songs of a song's
      // length are let in rather than showing nothing.
      if (await freshVisitorOnce()) verdicts = await mapLimit(vids, 6, async (v) => (surelyMusic(v) ? true : await isMusicVideo(v.videoId)));
      if (verdicts.every((x, i) => x !== false || surelyMusic(vids[i])) && verdicts.filter((x) => x === null).length >= 3) {
        verdicts = verdicts.map((x, i) => {
          if (x !== null) return x;
          const d = clock(text(vids[i].lengthText)) ?? 0;
          return d >= 90 && d <= 8 * 60;
        });
      }
    }
    for (let i = 0; i < vids.length && out.length < limit; i++) {
      if (verdicts[i] === true) push(videoToTrack(vids[i], sid));
    }
    pages++;
    page = nextP ? await nextP : null;
  }
  return out.slice(0, limit);
}

/**
 * Non-track hits: real artist channels first (the search page shows them
 * above playlists, per the "artists should lead" request), then playlists.
 * Artists come from the plain-www search — its `channelRenderer` is the
 * artist's real channel, while the YTMusic filter only knows auto-generated
 * "- Topic" pages — and the YTMusic rows fill in whatever is missing.
 * Playlists always get room: a popular artist query would otherwise fill the
 * whole card row with channels.
 */
async function collectEntities(query: string, sid: string, limit: number): Promise<SearchEntity[]> {
  const [www, artistJson, playlistJson] = await Promise.all([
    wwwSearch(query).catch(() => null),
    ytmSearch(query, 'artists').catch(() => null),
    ytmSearch(query, 'playlists').catch(() => null),
  ]);

  // The YTMusic filters answer *any* query with something — "how to tie a tie"
  // brought back the channel "tie atie" (measured 2026-12-03) — while the
  // plain-www search only returns a channel for queries that really are
  // artists (same probe: 0 channels). So the ytm fill rows must at least
  // contain the query, or vice versa; the www rows stay unfiltered.
  const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
  const relevant = (title: string) => {
    const t = title.toLowerCase().replace(/\s+/g, ' ').trim();
    return !!t && (t.includes(q) || q.includes(t));
  };

  const artists: SearchEntity[] = [];
  const playlists: SearchEntity[] = [];
  const seen = new Set<string>();
  const seenArtistNames = new Set<string>();
  const add = (list: SearchEntity[], e: SearchEntity) => {
    if (seen.has(e.path)) return;
    // the YTMusic filter's row usually repeats the real channel the www
    // search already gave us (same artist, "- Topic" id) — once is enough
    if (e.kind === 'artist') {
      const name = e.title.trim().toLowerCase();
      if (seenArtistNames.has(name)) return;
      seenArtistNames.add(name);
    }
    seen.add(e.path);
    list.push(e);
  };

  walk(www, (o) => {
    const c = o?.channelRenderer;
    if (!c || typeof c !== 'object') return;
    const id = typeof c.channelId === 'string' ? c.channelId : null;
    const title = text(c.title);
    if (!id || !title) return;
    add(artists, {
      kind: 'artist',
      sourceId: sid,
      title,
      // measured swapped on channelRenderer: subscriberCountText = "@handle",
      // videoCountText = "156K subscribers"
      subtitle: text(c.videoCountText) ?? text(c.subscriberCountText) ?? undefined,
      artwork: lastThumb(c.thumbnail?.thumbnails),
      path: `/yt/channel/${id}`,
    });
  });

  for (const it of musicItems(artistJson)) {
    const id = itemChannelId(it);
    const title = colText(it, 0).trim();
    if (!id || !title || !relevant(title)) continue;
    add(artists, { kind: 'artist', sourceId: sid, title, subtitle: colText(it, 1).trim() || undefined, artwork: itemArtwork(it), path: `/yt/channel/${id}` });
  }

  walk(www, (o) => {
    const l = o?.lockupViewModel;
    if (!l || typeof l !== 'object' || l.contentType !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') return;
    const id = typeof l.contentId === 'string' ? l.contentId : '';
    // RD… = auto-generated Mix: browsing `VLRD…` comes back empty (measured)
    if (!id || id.startsWith('RD')) return;
    const md = l.metadata?.lockupMetadataViewModel;
    const title = text(md?.title);
    if (!title) return;
    const parts = md?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts ?? [];
    const author = text(parts?.[0]?.text) ?? '';
    let badge: string | undefined;
    for (const ov of l.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.overlays ?? []) {
      const t = text(ov?.thumbnailOverlayBadgeViewModel?.thumbnailBadges?.[0]?.thumbnailBadgeViewModel?.text);
      if (t) {
        badge = t;
        break;
      }
    }
    add(playlists, {
      kind: 'playlist',
      sourceId: sid,
      title,
      subtitle: [author, badge].filter(Boolean).join(' · ') || undefined,
      artwork: lastThumb(l.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources),
      path: `/yt/playlist/${id}`,
    });
  });

  for (const it of musicItems(playlistJson)) {
    const raw = it?.navigationEndpoint?.browseEndpoint?.browseId ?? itemOverlayEndpoint(it)?.watchPlaylistEndpoint?.playlistId;
    const id = String(raw ?? '').replace(/^VL/, '');
    const title = colText(it, 0).trim();
    if (!id || !title || id.startsWith('UC') || !relevant(title)) continue;
    add(playlists, { kind: 'playlist', sourceId: sid, title, subtitle: colText(it, 1).trim() || undefined, artwork: itemArtwork(it), path: `/yt/playlist/${id}` });
  }

  const artistCap = Math.max(1, Math.ceil(limit * 0.6));
  return [...artists.slice(0, artistCap), ...playlists].slice(0, limit);
}

/* ───────────────────────── stream resolve ───────────────────────── */

interface StreamEntry {
  url: string;
  expires: number;
  /** The client the url came from. */
  tier: string;
}

/**
 * Clients whose stream url the player could not load (it answered, but the url was refused: 403, or a
 * PO token wanted). Tried last from then on, for this session.
 */
const demoted = new Set<string>();
const byPreference = (tiers: Tier[]) => [...tiers.filter((t) => !demoted.has(t.id)), ...tiers.filter((t) => demoted.has(t.id))];

/** The player could not load this video's url: forget it, and try its client last from now on. */
function dropStream(videoId: string) {
  const hit = streamCache.get(videoId);
  if (hit) demoted.add(hit.tier);
  streamCache.delete(videoId);
}

const streamCache = new Map<string, StreamEntry>();
const STREAM_TTL = 3.5 * 60 * 60 * 1000; // googlevideo urls live ~6h
const HLS_TTL = 30 * 60 * 1000;

/*
 * Visitor id. A `player` request with no visitorData looks like a fresh anonymous bot, and YouTube
 * answers every client with LOGIN_REQUIRED ("Sign in to confirm you're not a bot"), more so from
 * datacenter / VPN addresses. With the visitorData YouTube itself hands out, the same requests come
 * back OK (measured 2026-12-04: 3 clients × 2 videos, all LOGIN_REQUIRED without, all OK with).
 * It is kept on the device and replaced when YouTube starts refusing it.
 */
const VISITOR_KEY = 'yt:visitor';
const VISITOR_TTL = 3 * 24 * 3600 * 1000;
let visitorPromise: Promise<string | null> | null = null;

function savedVisitor(): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(VISITOR_KEY) || 'null') as { id: string; at: number } | null;
    return v && typeof v.id === 'string' && Date.now() - v.at < VISITOR_TTL ? v.id : null;
  } catch {
    return null;
  }
}

function visitorData(fresh = false): Promise<string | null> {
  if (!fresh) {
    const saved = savedVisitor();
    if (saved) return Promise.resolve(saved);
    if (visitorPromise) return visitorPromise;
  }
  visitorPromise = ytRequest<Json>('browse', { context: { client: WEB_CLIENT }, browseId: 'FEwhat_to_watch' })
    .then((j) => {
      const id = j?.responseContext?.visitorData;
      if (typeof id !== 'string' || !id) return null;
      localStorage.setItem(VISITOR_KEY, JSON.stringify({ id, at: Date.now() }));
      return id;
    })
    .catch(() => null)
    .finally(() => {
      visitorPromise = null;
    });
  return visitorPromise;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isBotCheck = (e: unknown) => /LOGIN_REQUIRED/.test(errorText(e));

/**
 * The "not a bot?" check (LOGIN_REQUIRED) comes and goes: a burst of requests, a visitor id YouTube has
 * gone off, a busy moment on a shared address. It usually clears within seconds, so before giving up we
 * try, in order: the saved visitor id; a new one; no visitor id on the two clients that do without; and,
 * after a few seconds, a new visitor id once more. The player keeps showing "loading" meanwhile.
 */
const BOT_RETRIES: Array<{ pause: number; visitor: () => Promise<string | null>; tiers: Tier[] }> = [
  { pause: 0, visitor: () => visitorData(), tiers: TIERS },
  { pause: 0, visitor: () => visitorData(true), tiers: TIERS },
  { pause: 1500, visitor: async () => null, tiers: NO_VISITOR_TIERS },
  { pause: 5000, visitor: () => visitorData(true), tiers: TIERS },
];

async function resolveStream(videoId: string): Promise<string> {
  const hit = streamCache.get(videoId);
  if (hit && hit.expires > Date.now()) return hit.url;
  for (const step of BOT_RETRIES) {
    if (step.pause) await wait(step.pause);
    try {
      return await resolveStreamOnce(videoId, await step.visitor(), step.tiers);
    } catch (e) {
      if (!isBotCheck(e)) throw e;
    }
  }
  throw new Error(YT_BOT_CHECK);
}

/** Shown when YouTube keeps asking for its bot check after every retry; the player does not skip on it. */
export const YT_BOT_CHECK =
  "YouTube wants to check this connection isn't a bot. This usually comes from the VPN's address: switch to another VPN server or location, then press play again.";

async function resolveStreamOnce(videoId: string, visitor: string | null, tiers: Tier[] = TIERS): Promise<string> {
  const why: string[] = [];
  for (const tier of byPreference(tiers)) {
    let j: Json;
    try {
      j = await ytRequest<Json>('player', {
        context: { client: visitor ? { ...tier.client, visitorData: visitor } : tier.client },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
        playbackContext: {
          contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS', signatureTimestamp: Math.floor(Date.now() / 86400000) },
        },
      });
    } catch (e) {
      why.push(`${tier.id}: ${errorText(e)}`);
      continue;
    }
    const play = j?.playabilityStatus?.status;
    if (typeof play === 'string' && play !== 'OK') {
      why.push(`${tier.id}: ${play}`);
      continue;
    }
    const sd: Json = j?.streamingData ?? {};
    const formats: Json[] = [...(Array.isArray(sd.formats) ? sd.formats : []), ...(Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [])];
    for (const itag of [...AUDIO_ITAGS, MUXED_ITAG]) {
      const f = formats.find((x) => Number(x?.itag) === itag && typeof x?.url === 'string');
      if (f) {
        streamCache.set(videoId, { url: f.url, expires: Date.now() + STREAM_TTL, tier: tier.id });
        return f.url;
      }
    }
    const anyFmt = formats.find((x) => typeof x?.url === 'string');
    if (anyFmt) {
      streamCache.set(videoId, { url: anyFmt.url, expires: Date.now() + STREAM_TTL, tier: tier.id });
      return anyFmt.url;
    }
    if (typeof sd.hlsManifestUrl === 'string') {
      // last resort: HLS (Safari plays it, Chromium does not)
      streamCache.set(videoId, { url: sd.hlsManifestUrl, expires: Date.now() + HLS_TTL, tier: tier.id });
      return sd.hlsManifestUrl;
    }
    why.push(`${tier.id}: no direct url`);
  }
  // every tier refused the same way — the video itself is blocked or removed,
  // so say that plainly instead of dumping the tier table at the user
  if (why.length && why.every((w) => w.includes('UNPLAYABLE'))) {
    throw new Error('YouTube: this video is unavailable — blocked in your region or removed.');
  }
  throw new Error(`YouTube: no playable stream (${why.join('; ')})`);
}

/* ───────────────────────── channel & playlist pages ───────────────────────── */

export interface YtListing {
  title: string;
  description?: string;
  artwork?: string;
  tracks: Track[];
  /** Channel pages of music artists: their YouTube Music sections (top songs, albums, …). */
  shelves?: YtArtistShelf[];
}

function findContinuation(root: Json): string | null {
  let token: string | null = null;
  const scan = (o: any) => {
    if (token || !o || typeof o !== 'object') return;
    if (typeof o.continuationCommand?.token === 'string') token = o.continuationCommand.token;
    else if (typeof o.continuationEndpoint?.browseEndpoint?.continuation === 'string') token = o.continuationEndpoint.browseEndpoint.continuation;
    else if (typeof o.continuationEndpoint?.continuationCommand?.token === 'string') token = o.continuationEndpoint.continuationCommand.token;
    else if (typeof o.nextContinuationData?.continuation === 'string') token = o.nextContinuationData.continuation;
    else for (const k of Object.keys(o)) scan(o[k]);
  };
  scan(root);
  return token;
}

/** Follow "load more" tokens so long playlists / upload lists are not cut at ~100 items. */
async function appendContinuations(root: Json, out: Track[], sid: string, artist: string, maxPages = 4): Promise<void> {
  const used = new Set<string>();
  let token = findContinuation(root);
  let pages = 0;
  while (token && pages < maxPages && !used.has(token)) {
    used.add(token);
    pages++;
    let j: Json;
    try {
      j = await ytRequest<Json>('browse', { context: { client: WEB_CLIENT }, continuation: token });
    } catch {
      break;
    }
    out.push(...lockupTracks(j, sid, artist));
    token = findContinuation(j);
  }
}

/** A YouTube playlist (browse with the `VL`-prefixed id). */
export async function fetchYtPlaylist(playlistId: string, sourceId = 'youtube', morePages = 4): Promise<YtListing> {
  const id = playlistId.replace(/^VL/, '');
  const j = await ytRequest<Json>('browse', { context: { client: WEB_CLIENT }, browseId: `VL${id}` });
  const metas: Json[] = [];
  walk(j, (o) => {
    if (o.playlistMetadataRenderer && !metas.length) metas.push(o.playlistMetadataRenderer);
  });
  const meta = metas[0];
  let tracks = lockupTracks(j, sourceId, '');
  if (tracks.length) {
    if (morePages > 0) await appendContinuations(j, tracks, sourceId, '', morePages);
  } else {
    // The www page lists nothing when every video in it is "unavailable"
    // ("11 unavailable videos are hidden", measured 2026-12-03) — the
    // YouTube Music client still hands back the rows with their video ids,
    // so the album shows up instead of an empty error page.
    const remix = await ytRequest<Json>('browse', { context: { client: ytmClient() }, browseId: `VL${id}` }).catch(() => null);
    for (const it of musicItems(remix)) {
      const t = songToTrack(it, sourceId);
      if (t && !tracks.some((x) => x.id === t.id)) tracks.push(t);
    }
  }
  const artwork = lastThumb(meta?.thumbnail?.thumbnails) ?? tracks[0]?.artworkKey;
  return {
    title: typeof meta?.title === 'string' ? meta.title : 'Playlist',
    description: typeof meta?.description === 'string' ? meta.description : undefined,
    artwork,
    tracks,
  };
}

/** The channel a "- Topic" page links out to most (its official artist channel). */
function topicChannelTarget(home: Json, self: string): string | null {
  const counts = new Map<string, number>();
  walk(home, (o) => {
    const b = o?.browseEndpoint?.browseId;
    if (typeof b === 'string' && b.startsWith('UC') && b !== self) counts.set(b, (counts.get(b) ?? 0) + 1);
  });
  let best: string | null = null;
  let bestN = 0;
  for (const [id, n] of counts) {
    if (n > bestN) {
      bestN = n;
      best = id;
    }
  }
  return best;
}

/** A YouTube channel: profile info plus its Videos tab (uploads). */
export async function fetchYtChannel(channelId: string, sourceId = 'youtube'): Promise<YtListing> {
  const readHome = async (id: string) => {
    const home = await ytRequest<Json>('browse', { context: { client: WEB_CLIENT }, browseId: id });
    const metas: Json[] = [];
    const micros: Json[] = [];
    const tabs: Json[] = [];
    let releases: string | null = null;
    walk(home, (o) => {
      if (o.channelMetadataRenderer && !metas.length) metas.push(o.channelMetadataRenderer);
      if (o.microformatDataRenderer && !micros.length) micros.push(o.microformatDataRenderer);
      if (o.tabRenderer?.title === 'Videos' && !tabs.length) tabs.push(o.tabRenderer);
      const rp = o.tabRenderer?.endpoint?.browseEndpoint?.params;
      if (o.tabRenderer?.title === 'Releases' && typeof rp === 'string') releases = rp;
    });
    return { home, meta: metas[0], micro: micros[0], tab: tabs[0], releases: releases as string | null };
  };
  const titleOf = (m: Json | undefined) => (typeof m?.title === 'string' ? m.title : '');

  let id = channelId;
  // the YouTube Music sections load alongside the channel page
  const musicShelves = fetchYtArtistShelves(channelId, sourceId).catch(() => [] as YtArtistShelf[]);
  let page = await readHome(id);
  // Auto-generated "- Topic" pages (what the YTMusic artists filter returns)
  // are nearly empty — one lockup for Rick Astley, measured 2026-12-02 — but
  // they link out to the artist's real channel: follow the most-referenced
  // one and load that instead.
  if (/-\s*Topic$/i.test(titleOf(page.meta))) {
    const target = topicChannelTarget(page.home, id);
    const alt = target ? await readHome(target).catch(() => null) : null;
    if (alt && titleOf(alt.meta) && !/-\s*Topic$/i.test(titleOf(alt.meta))) {
      id = target as string;
      page = alt;
    }
  }

  const artist = titleOf(page.meta);
  const tabParams = typeof page.tab?.endpoint?.browseEndpoint?.params === 'string' ? page.tab.endpoint.browseEndpoint.params : null;

  const loadVideos = async (params: string) => {
    const v = await ytRequest<Json>('browse', { context: { client: WEB_CLIENT }, browseId: id, params });
    const tracks = lockupTracks(v, sourceId, artist);
    await appendContinuations(v, tracks, sourceId, artist, 1);
    return { v, tracks };
  };

  const first = await loadVideos(tabParams ?? VIDEOS_TAB_PARAMS);
  let tracks = first.tracks;
  if (!tracks.length && tabParams && tabParams !== VIDEOS_TAB_PARAMS) {
    const retry = await loadVideos(VIDEOS_TAB_PARAMS);
    tracks = retry.tracks;
  }
  // uploads: music only. Vlogs, interviews and behind-the-scenes go; when YouTube will not say (bad
  // connection), the upload stays: it is the artist's own channel, so it is most likely music.
  const flags = await mapLimit(tracks, 6, async (t) => (await isMusicVideo(String(t.extra?.ytVideoId ?? t.sourceTrackId))) !== false);
  tracks = tracks.filter((_, i) => flags[i]);

  let shelves = await musicShelves;
  if (!shelves.length && id !== channelId) shelves = await fetchYtArtistShelves(id, sourceId).catch(() => []);
  const name = artist.replace(/\s*-\s*Topic$/i, '');
  // No Songs / Albums from YouTube Music: it is not offered in some countries (Iran, which VPNs such as
  // WARP still report), and then the artist page only has playlists. Build them from the channel's
  // Releases tab on plain YouTube instead.
  if (!shelves.some((s) => s.kind === 'songs' || s.kind === 'albums' || s.kind === 'singles')) {
    const extra = await releaseShelves(id, page.releases, sourceId, name).catch(() => [] as YtArtistShelf[]);
    shelves = [...extra, ...shelves];
  }
  for (const sh of shelves) for (const t of sh.tracks ?? []) if (!t.artist || t.artist === 'Unknown artist') t.artist = name;

  return {
    title: artist || 'Artist',
    description: typeof page.meta?.description === 'string' ? page.meta.description : undefined,
    artwork: lastThumb(page.micro?.thumbnail?.thumbnails),
    tracks,
    shelves,
  };
}

/* ───────────────────────── artist page (YouTube Music shelves) ───────────────────────── */

export type YtArtistShelfKind = 'songs' | 'albums' | 'singles' | 'videos' | 'playlists' | 'artists';

export interface YtArtistShelf {
  title: string;
  kind: YtArtistShelfKind;
  tracks?: Track[];
  entities?: SearchEntity[];
  /** Route of the full list ("See all"), when YouTube Music has one we can open. */
  morePath?: string;
}

/** Which kind of shelf a YouTube Music artist-page title is (titles measured 2026-12-04, English UI). */
function shelfKind(title: string, sample: Json | undefined): YtArtistShelfKind | null {
  const t = title.toLowerCase();
  if (/^(top )?songs$/.test(t)) return 'songs';
  if (t === 'albums') return 'albums';
  if (t.startsWith('singles')) return 'singles';
  if (t === 'videos' || t.startsWith('live')) return 'videos';
  if (t.startsWith('fans might') || t.startsWith('similar')) return 'artists';
  if (t.startsWith('featured on') || t.startsWith('playlists')) return 'playlists';
  // unknown title: tell by what is in it
  const r = sample?.musicTwoRowItemRenderer;
  if (!r) return sample?.musicResponsiveListItemRenderer ? 'songs' : null;
  const nav = r.navigationEndpoint?.browseEndpoint?.browseId;
  if (typeof nav === 'string' && nav.startsWith('UC')) return 'artists';
  if (typeof nav === 'string' && nav.startsWith('VL')) return 'playlists';
  if (typeof nav === 'string' && nav.startsWith('MPRE')) return 'albums';
  if (r.navigationEndpoint?.watchEndpoint?.videoId) return 'videos';
  return null;
}

/** "VLPL…" / "VLOLAK…" / "UC…" → in-app route. */
function routeFor(browseId: string | undefined | null): string | undefined {
  if (!browseId) return undefined;
  if (browseId.startsWith('VL')) return `/yt/playlist/${browseId.slice(2)}`;
  if (browseId.startsWith('UC')) return `/yt/channel/${browseId}`;
  return undefined;
}

/** A card of a carousel (album, single, video, playlist, artist). */
function twoRowArt(r: Json): string | undefined {
  return lastThumb(r?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails);
}

function twoRowPlay(r: Json): Json | null {
  return r?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint ?? null;
}

function twoRowVideo(r: Json, sid: string, artist: string): Track | null {
  const videoId = r?.navigationEndpoint?.watchEndpoint?.videoId ?? twoRowPlay(r)?.watchEndpoint?.videoId;
  const title = text(r?.title)?.trim();
  if (typeof videoId !== 'string' || !title) return null;
  const sub = (r?.subtitle?.runs ?? []) as Json[];
  const by = sub.find((x) => String(x?.navigationEndpoint?.browseEndpoint?.browseId ?? '').startsWith('UC'));
  const viewsRun = sub.map((x) => String(x?.text ?? '')).find((x) => /views?$/i.test(x));
  return {
    id: `${sid}:${videoId}`,
    sourceId: sid,
    sourceTrackId: videoId,
    title,
    artist: String(by?.text ?? sub[0]?.text ?? artist ?? '').replace(/\s*-\s*Topic$/i, '').trim() || artist || 'Unknown artist',
    artworkKey: thumb(videoId),
    offline: false,
    addedAt: Date.now(),
    extra: {
      ytVideoId: videoId,
      channelId: by?.navigationEndpoint?.browseEndpoint?.browseId ?? null,
      popularity: views(viewsRun),
      video: true,
    },
  };
}

function twoRowEntity(r: Json, kind: YtArtistShelfKind, sid: string): SearchEntity | null {
  const title = text(r?.title)?.trim();
  if (!title) return null;
  const nav = r?.navigationEndpoint?.browseEndpoint?.browseId as string | undefined;
  const subtitle = text(r?.subtitle)?.trim() || undefined;
  if (kind === 'artists') {
    const path = routeFor(nav);
    return path ? { kind: 'artist', sourceId: sid, title, subtitle, artwork: twoRowArt(r), path } : null;
  }
  // albums and singles open as their OLAK… playlist (the MPRE… album page needs a different parser)
  const playlistId = twoRowPlay(r)?.watchPlaylistEndpoint?.playlistId as string | undefined;
  const path = nav?.startsWith('VL') ? routeFor(nav) : playlistId ? `/yt/playlist/${playlistId}` : undefined;
  return path ? { kind: 'playlist', sourceId: sid, title, subtitle, artwork: twoRowArt(r), path } : null;
}

/**
 * The shelves of a YouTube Music artist page: Top songs, Albums, Singles & EPs, Videos, Live performances,
 * Featured on, Playlists, Fans might also like. Empty for channels that are not music artists.
 */
export async function fetchYtArtistShelves(channelId: string, sid = 'youtube', artist = ''): Promise<YtArtistShelf[]> {
  const j = await ytRequest<Json>('browse', { context: { client: ytmClient() }, browseId: channelId });
  const shelves: YtArtistShelf[] = [];
  walk(j, (o) => {
    const shelf = o?.musicShelfRenderer ?? o?.musicCarouselShelfRenderer;
    if (!shelf || typeof shelf !== 'object') return;
    const head = shelf.header?.musicCarouselShelfBasicHeaderRenderer;
    const title = (text(shelf.title) ?? text(head?.title) ?? '').trim();
    const items = (shelf.contents ?? []) as Json[];
    if (!title || !items.length) return;
    const kind = shelfKind(title, items[0]);
    if (!kind) return;
    const more =
      shelf.bottomEndpoint?.browseEndpoint?.browseId ??
      head?.moreContentButton?.buttonRenderer?.navigationEndpoint?.browseEndpoint?.browseId ??
      head?.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;
    const out: YtArtistShelf = { title, kind, morePath: typeof more === 'string' && more.startsWith('VL') ? routeFor(more) : undefined };
    if (kind === 'songs') {
      out.tracks = items.map((it) => (it.musicResponsiveListItemRenderer ? songToTrack(it.musicResponsiveListItemRenderer, sid) : null)).filter((t): t is Track => !!t);
    } else if (kind === 'videos') {
      out.tracks = items.map((it) => (it.musicTwoRowItemRenderer ? twoRowVideo(it.musicTwoRowItemRenderer, sid, artist) : null)).filter((t): t is Track => !!t);
    } else {
      out.entities = items.map((it) => (it.musicTwoRowItemRenderer ? twoRowEntity(it.musicTwoRowItemRenderer, kind, sid) : null)).filter((e): e is SearchEntity => !!e);
    }
    if (out.tracks?.length || out.entities?.length) shelves.push(out);
  });
  return shelves;
}

/** Releases tab of a channel, measured default (used when the tab is not on the home page). */
const RELEASES_TAB_PARAMS = 'EghyZWxlYXNlc_IGBQoDsgEA';

/**
 * Songs, Albums and Singles & EPs from a channel's Releases tab on plain YouTube (measured 2026-12-04:
 * `playlistRenderer`s of OLAK… album playlists with their song count). Seven songs or more is an album.
 * Songs are the tracks of the newest few releases.
 */
async function releaseShelves(channelId: string, params: string | null, sid: string, artist: string): Promise<YtArtistShelf[]> {
  const j = await ytRequest<Json>('browse', { context: { client: WEB_CLIENT }, browseId: channelId, params: params ?? RELEASES_TAB_PARAMS });
  const releases: { id: string; title: string; count: number; art?: string }[] = [];
  walk(j, (o) => {
    const p = o?.playlistRenderer ?? o?.gridPlaylistRenderer;
    if (!p || typeof p.playlistId !== 'string' || releases.some((r) => r.id === p.playlistId)) return;
    const title = text(p.title)?.trim();
    if (!title) return;
    const count = parseInt(String(p.videoCount ?? text(p.videoCountText) ?? text(p.videoCountShortText) ?? '0').replace(/\D/g, ''), 10) || 0;
    const art = lastThumb(p.thumbnails?.[0]?.thumbnails) ?? lastThumb(p.thumbnail?.thumbnails);
    releases.push({ id: p.playlistId, title, count, art });
  });
  if (!releases.length) return [];

  const entity = (r: (typeof releases)[number], kind: string): SearchEntity => ({
    kind: 'playlist',
    sourceId: sid,
    title: r.title,
    subtitle: r.count > 1 ? `${kind} · ${r.count} songs` : kind,
    artwork: r.art,
    path: `/yt/playlist/${r.id}`,
  });
  const albums = releases.filter((r) => r.count >= 7);
  const singles = releases.filter((r) => r.count < 7);

  // newest releases first on the tab: their songs make the Songs shelf
  const lists = await Promise.all(releases.slice(0, 4).map((r) => fetchYtPlaylist(r.id, sid, 0).catch(() => null)));
  const songs: Track[] = [];
  for (const l of lists) {
    for (const t of l?.tracks ?? []) {
      if (songs.length >= 20 || songs.some((s) => s.id === t.id)) continue;
      if (!t.artist || t.artist === 'Unknown artist') t.artist = artist;
      songs.push(t);
    }
  }

  const out: YtArtistShelf[] = [];
  if (songs.length) out.push({ title: 'Songs', kind: 'songs', tracks: songs });
  if (albums.length) out.push({ title: 'Albums', kind: 'albums', entities: albums.map((r) => entity(r, 'Album')) });
  if (singles.length) out.push({ title: 'Singles & EPs', kind: 'singles', entities: singles.map((r) => entity(r, r.count > 1 ? 'EP' : 'Single')) });
  return out;
}

/* ───────────────────────── downloads (installed app only) ───────────────────────── */

async function downloadAudio(track: Track, onProgress?: (p: number) => void): Promise<Blob> {
  if (!isCapacitorApp()) throw new Error('Downloads work in the installed app only');
  const url = await resolveStream(String(track.extra?.ytVideoId ?? track.sourceTrackId));
  return nativeGetBlob(url, onProgress);
}

/* ───────────────────────── lyrics: what YouTube Music shows in its Lyrics tab ───────────────────────── */

/**
 * YouTube Music's own lyrics (licensed from Musixmatch / LyricFind), which cover far more songs than the
 * free databases, Persian ones included. Plain text: the Lyrics tab of the song's "next" page points at
 * an MPLY… browse page that holds them.
 */
export async function fetchYtLyrics(videoId: string): Promise<{ text: string; source: string } | null> {
  const next = await ytRequest<Json>('next', { context: { client: ytmClient() }, videoId, isAudioOnly: true });
  let browseId: string | null = null;
  walk(next, (o) => {
    const id = o.tabRenderer?.endpoint?.browseEndpoint?.browseId;
    if (!browseId && typeof id === 'string' && id.startsWith('MPLY')) browseId = id;
  });
  if (!browseId) return null;
  const page = await ytRequest<Json>('browse', { context: { client: ytmClient() }, browseId });
  let lyrics: string | null = null;
  let source = 'YouTube Music';
  walk(page, (o) => {
    const shelf = o.musicDescriptionShelfRenderer;
    if (!shelf || lyrics) return;
    lyrics = text(shelf.description)?.trim() || null;
    const footer = text(shelf.footer);
    if (footer) source = footer.replace(/^Source:\s*/i, '').trim() || source;
  });
  return lyrics ? { text: lyrics, source } : null;
}


/* ───────────────────────── source registration ───────────────────────── */

/* ───────────────────────── "more like this": YouTube Music's radio ───────────────────────── */

/** The endless radio YouTube Music builds from one song: what plays after it (measured 2026-12-04: 50 songs). */
/** A row of YouTube Music's "Up next" panel → Track. */
function panelTrack(r: Json, sid: string): Track | null {
  if (!r || typeof r.videoId !== 'string') return null;
  const title = text(r.title)?.trim();
  if (!title) return null;
  // "Artist • Album • 2017" (songs) or "Channel • 1.2M views" (videos)
  const parts = (text(r.longBylineText) ?? '').split(' • ').map((x) => x.trim());
  const runs: Json[] = r.longBylineText?.runs ?? [];
  const channelId = runs.map((x) => x?.navigationEndpoint?.browseEndpoint?.browseId).find((b) => typeof b === 'string' && b.startsWith('UC')) ?? null;
  const art = lastThumb(r.thumbnail?.thumbnails)?.replace(/=w\d+-h\d+/, '=w544-h544');
  return {
    id: `${sid}:${r.videoId}`,
    sourceId: sid,
    sourceTrackId: r.videoId,
    title,
    artist: parts[0]?.replace(/\s*-\s*Topic$/i, '') || 'Unknown artist',
    album: parts.length >= 3 && !/views?$/i.test(parts[1]) ? parts[1] : undefined,
    duration: clock(text(r.lengthText)),
    artworkKey: art ?? thumb(r.videoId),
    offline: false,
    addedAt: Date.now(),
    extra: { ytVideoId: r.videoId, channelId },
  };
}

export async function fetchYtRadio(videoId: string, sid = 'youtube'): Promise<Track[]> {
  const j = await ytRequest<Json>('next', { context: { client: ytmClient() }, videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true });
  const out: Track[] = [];
  walk(j, (o) => {
    const t = panelTrack(o.playlistPanelVideoRenderer, sid);
    if (t && !out.some((x) => x.id === t.id)) out.push(t);
  });
  return out;
}

/**
 * Songs from a list of video ids (a `watch_videos?video_ids=…` link, or a single video link), in that
 * order. Each one is looked up on its own "Up next" page, a few at a time; ids YouTube no longer has
 * are skipped.
 */
export async function fetchYtVideos(ids: string[], sid = 'youtube', onProgress?: (done: number, total: number) => void): Promise<Track[]> {
  const out: (Track | null)[] = new Array(ids.length).fill(null);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      const id = ids[i];
      try {
        const j = await ytRequest<Json>('next', { context: { client: ytmClient() }, videoId: id, isAudioOnly: true });
        walk(j, (o) => {
          if (!out[i] && o.playlistPanelVideoRenderer?.videoId === id) out[i] = panelTrack(o.playlistPanelVideoRenderer, sid);
        });
      } catch {
        /* skipped */
      }
      onProgress?.(++done, ids.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  return out.filter((t): t is Track => !!t);
}

/* ───────────────────────── home: what is popular right now ───────────────────────── */

/**
 * YouTube's chart playlists, measured 2026-12-04. The charts page is read on
 * every refresh and wins; these are only used when it does not answer.
 */
const CHART_FALLBACK = {
  dailyUS: 'PL4fGSI1pDJn61unMfmrUSz68RT8IFFnks',
  top100US: 'PL4fGSI1pDJn69On1f-8NAvX_CYlx7QyZc',
  trendingUS: 'OLAK5uy_kNWGJvgWVqlt5LsFDL9Sdluly4M8TvGkM',
  hiphop: 'PL4fGSI1pDJn4fmCoF1vKHLtivI0f9yHiF',
  pop: 'PL4fGSI1pDJn77aK7sAW2AT0oOzo5inWY8',
  latin: 'PL4fGSI1pDJn5O8siDeZuI_4hbk6JWtTX1',
  dance: 'PL4fGSI1pDJn4rBU0RHnR6-b1_uE20CzRH',
  rock: 'PL4fGSI1pDJn5LOptOQixqnzXNGjNXAgYY',
};

/**
 * Iran has no YouTube chart, so Persian shelves come from the most-viewed
 * public playlists (measured 2026-12-04: "Most Played Songs" by Top Persian
 * Music, 1.8M views; "جدیدترین آهنگ‌های ایرانی", 519K views). When one
 * disappears, the same search picks the next most-viewed one.
 */
const PERSIAN = [
  { title: 'Persian Hits', id: 'PLlVABjnN0Zp99I24XK1Pydc2sxcZHVEnX', query: 'Top Persian songs', order: 1, topics: ['persian', 'pop'] },
  { title: 'New Persian Songs', id: 'PL46nY5LDQuM7D0B1KtCpfHk0SkD64GKdI', query: 'آهنگ جدید ایرانی', order: 4, topics: ['persian', 'pop'] },
  { title: 'Persian Rap', id: 'PLA0ymjBU3Pd-qHIlmKGAD_87GN-sXNUV2', query: 'Persian rap', order: 11, topics: ['persian', 'hiphop'] },
];

interface ChartsPage {
  playlists: { title: string; id: string }[];
  artists: SearchEntity[];
}

/** YouTube Music charts for one country ('ZZ' = global): chart playlists and top artists. */
async function chartsPage(country: string, sid: string): Promise<ChartsPage> {
  const j = await ytRequest<Json>('browse', { context: { client: ytmClient() }, browseId: 'FEmusic_charts', formData: { selectedValues: [country] } });
  const out: ChartsPage = { playlists: [], artists: [] };
  walk(j, (o) => {
    const card = o.musicTwoRowItemRenderer;
    const cardId = card?.navigationEndpoint?.browseEndpoint?.browseId;
    const cardTitle = text(card?.title);
    if (typeof cardId === 'string' && cardId.startsWith('VL') && cardTitle) out.playlists.push({ title: cardTitle, id: cardId.slice(2) });
    const row = o.musicResponsiveListItemRenderer;
    const rowId = row?.navigationEndpoint?.browseEndpoint?.browseId;
    if (typeof rowId === 'string' && rowId.startsWith('UC')) {
      const name = text(row.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
      if (name && !out.artists.some((a) => a.path.endsWith(rowId))) {
        const art = itemArtwork(row)?.replace(/=w\d+-h\d+/, '=w400-h400');
        out.artists.push({ kind: 'artist', sourceId: sid, title: name, artwork: art, path: `/yt/channel/${rowId}` });
      }
    }
  });
  return out;
}

/** The most-viewed public playlist for a query (YouTube Music community playlists). */
async function topPlaylistFor(query: string): Promise<string | null> {
  const j = await ytmSearch(query, 'playlists');
  let best: { id: string; views: number } | null = null;
  walk(j, (o) => {
    const r = o.musicResponsiveListItemRenderer;
    const id = r?.navigationEndpoint?.browseEndpoint?.browseId;
    if (typeof id !== 'string' || !id.startsWith('VL')) return;
    const line = (r.flexColumns ?? []).map((c: any) => text(c?.musicResponsiveListItemFlexColumnRenderer?.text) ?? '').join(' ');
    const n = views(/([\d.,]+\s*[KMB]?)\s+views/i.exec(line)?.[1]);
    if (!best || n > best.views) best = { id: id.slice(2), views: n };
  });
  return (best as { id: string } | null)?.id ?? null;
}

async function popularShelves(sid: string): Promise<BrowseShelf[]> {
  const [global, us] = await Promise.all([chartsPage('ZZ', sid).catch(() => null), chartsPage('US', sid).catch(() => null)]);
  const chart = (page: ChartsPage | null, re: RegExp, fallback: string) => page?.playlists.find((p) => re.test(p.title))?.id ?? fallback;
  const plan: { title: string; id: () => Promise<string | null>; style: 'cards' | 'ranked'; order: number; topics?: string[] }[] = [
    // The global charts are mostly India by view count (measured 2026-12-04); the US charts carry the worldwide hits
    { title: 'Top Songs Today', id: async () => chart(us, /^Daily Top Music Videos/i, CHART_FALLBACK.dailyUS), style: 'ranked', order: 0, topics: ['global'] },
    { title: 'Trending Now', id: async () => chart(us, /^Trending 20/i, CHART_FALLBACK.trendingUS), style: 'cards', order: 3, topics: ['global'] },
    { title: 'Top 100', id: async () => chart(us, /^Top 100 Music Videos/i, CHART_FALLBACK.top100US), style: 'ranked', order: 5, topics: ['global'] },
    { title: 'Hip-Hop Hits', id: async () => chart(us, /Top 50 Hip Hop/i, CHART_FALLBACK.hiphop), style: 'cards', order: 6, topics: ['hiphop'] },
    { title: 'Pop Hits', id: async () => chart(us, /Top 50 Pop/i, CHART_FALLBACK.pop), style: 'cards', order: 7, topics: ['pop'] },
    { title: 'Latin Hits', id: async () => chart(us, /Top 50 Latin/i, CHART_FALLBACK.latin), style: 'cards', order: 8, topics: ['latin'] },
    { title: 'Dance & Electronic', id: async () => chart(us, /Top 50 Dance/i, CHART_FALLBACK.dance), style: 'cards', order: 9, topics: ['electronic'] },
    { title: 'Rock Hits', id: async () => chart(us, /Top 50 Rock/i, CHART_FALLBACK.rock), style: 'cards', order: 10, topics: ['rock'] },
    ...PERSIAN.map((p) => ({ title: p.title, id: async () => p.id, style: 'cards' as const, order: p.order, topics: p.topics })),
  ];
  const load = async (id: string | null) => (id ? (await fetchYtPlaylist(id, sid, 0)).tracks : []);
  const shelves = await Promise.all(
    plan.map(async (p): Promise<BrowseShelf> => {
      let tracks = await load(await p.id()).catch(() => [] as Track[]);
      const persian = PERSIAN.find((x) => x.title === p.title);
      if (!tracks.length && persian) tracks = await load(await topPlaylistFor(persian.query).catch(() => null)).catch(() => []);
      return { title: p.title, tracks: tracks.slice(0, p.style === 'ranked' ? 40 : 20), style: p.style, order: p.order, topics: p.topics };
    }),
  );
  const artists = us?.artists.length ? us.artists : (global?.artists ?? []);
  if (artists.length) shelves.push({ title: 'Popular Artists', tracks: [], entities: artists.slice(0, 20), style: 'artists', order: 2 });
  return shelves.filter((sh) => sh.tracks.length || sh.entities?.length).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export const youtubeSourceKind: SourceKindInfo = {
  kind: 'youtube',
  label: 'YouTube',
  description: 'YouTube search and playback, straight from this device — no server in between.',
  fields: [],
  factory: (config) => {
    const sid = config.id;
    const streamUrlOf = (track: Track) => resolveStream(String(track.extra?.ytVideoId ?? track.sourceTrackId));
    const search = (query: string, limit = 30) => searchTracks(query, sid, limit);

    const source: MusicSource = {
      id: config.id,
      name: config.name,
      kind: 'youtube',
      capabilities: { search: true, download: isCapacitorApp() },
      search,
      searchEntities: (query, limit = 8) => collectEntities(query, sid, limit),
      async match(meta: TrackMeta) {
        const results = await search(`${meta.artist} ${meta.title}`.trim(), 20);
        return bestMatch(meta, results);
      },
      getStreamUrl: streamUrlOf,
      getDownloadUrl: streamUrlOf,
      streamFailed: (track: Track) => dropStream(String(track.extra?.ytVideoId ?? track.sourceTrackId)),
      downloadAudio,
      browse: () => popularShelves(sid),
      async related(track: Track) {
        // a YouTube song radios from itself; anything else is found on YouTube first
        let videoId = track.sourceId === sid || track.extra?.ytVideoId ? String(track.extra?.ytVideoId ?? track.sourceTrackId) : null;
        if (!videoId) videoId = (await search(`${track.artist} ${track.title}`.trim(), 5))[0]?.sourceTrackId ?? null;
        if (!videoId) return [];
        return (await fetchYtRadio(videoId, sid)).filter((t) => t.sourceTrackId !== videoId);
      },
    };
    return source;
  },
};
