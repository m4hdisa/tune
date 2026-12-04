import { db } from './db';
import { normalize } from './match';
import { expandQuery, hasPersian } from './persian';
import { settingsStore } from './settings';
import { fetchYtLyrics } from '../sources/youtube';
import type { LyricLine, Lyrics, Track } from './types';

/**
 * Lyrics, in order of preference:
 *  1. Lyrics the user added by hand (stored on the device, never overwritten)
 *  2. LRCLIB (https://lrclib.net) — free, open, time-synced lyrics
 *  3. YouTube Music's Lyrics tab — plain text, but it has most songs (Persian too)
 *  4. lyrics.ovh — free plain-text lyrics
 * Several spellings of the title/artist are tried (remix/feat. stripped,
 * "Artist - Title" titles split). Results — including "not found" — are cached
 * in IndexedDB so lyrics also work offline.
 */

const LRCLIB = 'https://lrclib.net/api';
const OVH = 'https://api.lyrics.ovh/v1';
const NOT_FOUND_RETRY_MS = 3 * 24 * 3600 * 1000;
const CACHE_VERSION = 4; // bump when the search logic improves, so old "not found" entries are retried

interface LrclibRecord {
  trackName: string;
  artistName: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

type StoredLyrics = Lyrics & { v?: number; manual?: boolean; source?: string };

export const lyricsKey = (t: Pick<Track, 'artist' | 'title'>) => `${normalize(t.artist)}|${normalize(t.title)}`;

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  let offset = 0;
  for (const raw of lrc.split(/\r?\n/)) {
    const off = /^\[offset:\s*([+-]?\d+)\]/i.exec(raw);
    if (off) {
      offset = Number(off[1]) / 1000;
      continue;
    }
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) {
      const seconds = Number(m[1]) * 60 + Number(m[2].replace(':', '.'));
      lines.push({ time: Math.max(0, seconds - offset), text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

const isLrc = (text: string) => /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/m.test(text);

/* ───────────────────────── query variants ───────────────────────── */

const STRIP = [
  /\s*[([][^)\]]*(?:remix|edit|mix|version|remaster(?:ed)?|live|feat\.?|ft\.?|prod\.?|official|lyrics?|audio|video|explicit|clean)[^)\]]*[)\]]/gi,
  /\s+[-–]\s+(?:[^-–]*\s)?(?:remix|edit|mix|version|remaster(?:ed)?|live)\b.*$/gi,
  /\s+(?:feat\.?|ft\.?|featuring)\s.+$/gi,
  // upload labels: "(Directed by @AkioXo)", "(Mood Clip by …)", "[Visualizer]", "(Shot on iPhone …)", "| Official Music Video"
  /\s*[([][^)\]]*(?:\bby\b|@|directed|clip|visuali[sz]er|teaser|shot on|performance|session|\b4k\b|\bhd\b)[^)\]]*[)\]]/gi,
  /\s*[|｜].*$/g,
];

function cleanTitle(s: string) {
  let out = s;
  for (const re of STRIP) out = out.replace(re, '');
  return out.replace(/\s{2,}/g, ' ').trim();
}

const firstArtist = (s: string) => s.split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\band\b)\s*/i)[0]?.trim() ?? s;

/** Different ways to ask for the same song, best guess first. */
export function queryVariants(track: Pick<Track, 'title' | 'artist'>) {
  const out: { artist: string; title: string }[] = [];
  const add = (artist: string, title: string) => {
    artist = artist.trim();
    title = title.trim();
    if (!title || out.some((v) => v.artist === artist && v.title === title)) return;
    out.push({ artist, title });
  };
  const artist = track.artist ?? '';
  // Persian singers are mostly listed under their Latin name on LRCLIB ("Googoosh", not «گوگوش»)
  const artists = [...new Set([firstArtist(artist), ...expandQuery(firstArtist(artist)).slice(1)])].filter(Boolean);
  const latinArtist = artists.find((a) => !hasPersian(a)) ?? artists[0] ?? '';

  // Mixed-script upload titles: "Man Amadeam گوگوش،من آمده ام" → "Man Amadeam" and «من آمده ام»
  const title = cleanTitle(track.title);
  const latinPart = title.replace(/[؀-ۿ‌]+/g, ' ').replace(/[،,]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const persianPart = hasPersian(title) ? title.replace(/[A-Za-z]+/g, ' ').replace(/^[\s،,\-–]+|[\s،,\-–]+$/g, '').replace(/\s{2,}/g, ' ').trim() : '';

  add(artist, track.title);
  if (latinPart && latinPart !== title && hasPersian(title)) add(latinArtist, latinPart);
  add(latinArtist, title);
  add(firstArtist(artist), title);
  if (persianPart && persianPart !== title) add(artists.find(hasPersian) ?? firstArtist(artist), persianPart);
  // Uploads titled "Artist - Song (Remix)" where the uploader is someone else
  const parts = track.title.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    add(parts[0], cleanTitle(parts.slice(1).join(' - ')));
    add(firstArtist(parts[0]), cleanTitle(parts[1]));
  }
  return out.slice(0, 6);
}

/* ───────────────────────── providers ───────────────────────── */

async function fetchJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Lyrics service error (${res.status})`);
  return res.json() as Promise<T>;
}

const hasText = (r: LrclibRecord | null | undefined) => !!r && (!!r.syncedLyrics || !!r.plainLyrics || !!r.instrumental);

async function fromLrclib(track: Track): Promise<LrclibRecord | null> {
  const variants = queryVariants(track);
  // exact lookups first (LRCLIB matches duration ±2s)
  if (track.duration) {
    for (const v of variants.slice(0, 2)) {
      if (!v.artist) continue;
      const p = new URLSearchParams({ track_name: v.title, artist_name: v.artist, duration: String(Math.round(track.duration)) });
      const exact = await fetchJson<LrclibRecord>(`${LRCLIB}/get?${p}`).catch(() => null);
      if (hasText(exact)) return exact;
    }
  }
  for (const v of variants) {
    const p = v.artist ? new URLSearchParams({ track_name: v.title, artist_name: v.artist }) : new URLSearchParams({ q: v.title });
    const results = (await fetchJson<LrclibRecord[]>(`${LRCLIB}/search?${p}`).catch(() => null)) ?? [];
    const best = pickBest(results, track);
    if (best) return best;
  }
  // last resort: free-text search with everything we know
  const q = `${firstArtist(track.artist)} ${cleanTitle(track.title)}`.trim();
  const results = (await fetchJson<LrclibRecord[]>(`${LRCLIB}/search?${new URLSearchParams({ q })}`).catch(() => null)) ?? [];
  return pickBest(results, track);
}

function pickBest(results: LrclibRecord[], track: Track) {
  const wanted = normalize(cleanTitle(track.title));
  return (
    results
      .filter(hasText)
      .filter((r) => !track.duration || !r.duration || Math.abs(track.duration - r.duration) < 12)
      // the title must really be the same song
      .filter((r) => {
        const got = normalize(cleanTitle(r.trackName));
        return got && (wanted.includes(got) || got.includes(wanted));
      })
      .map((r) => ({ r, score: (r.syncedLyrics ? 10 : 0) - (track.duration && r.duration ? Math.abs(track.duration - r.duration) : 5) }))
      .sort((a, b) => b.score - a.score)[0]?.r ?? null
  );
}

/** The YouTube video behind a track, when it came from YouTube. */
function youtubeVideoId(track: Track): string | null {
  if (track.extra?.ytVideoId) return String(track.extra.ytVideoId);
  const kind = settingsStore.get().sources.find((s) => s.id === track.sourceId)?.kind;
  return kind === 'youtube' ? track.sourceTrackId : null;
}

async function fromYoutubeMusic(track: Track): Promise<{ text: string; source: string } | null> {
  const id = youtubeVideoId(track);
  return id ? fetchYtLyrics(id).catch(() => null) : null;
}

async function fromLyricsOvh(track: Track): Promise<string | null> {
  for (const v of queryVariants(track)) {
    if (!v.artist) continue;
    const j = await fetchJson<{ lyrics?: string }>(`${OVH}/${encodeURIComponent(v.artist)}/${encodeURIComponent(v.title)}`).catch(() => null);
    const text = j?.lyrics?.replace(/\r/g, '').replace(/^Paroles de la chanson.*\n/i, '').trim();
    if (text) return text;
  }
  return null;
}

/* ───────────────────────── public API ───────────────────────── */

function build(key: string, synced: LyricLine[] | null, plain: string | null, extra: Partial<StoredLyrics> = {}): StoredLyrics {
  return {
    key,
    synced: synced?.length ? synced : null,
    plain: plain || null,
    instrumental: false,
    found: !!(synced?.length || plain),
    fetchedAt: Date.now(),
    v: CACHE_VERSION,
    ...extra,
  };
}

const inflight = new Map<string, Promise<StoredLyrics>>();

export function getLyrics(track: Track, force = false): Promise<StoredLyrics> {
  const key = lyricsKey(track);
  const running = inflight.get(key);
  if (running && !force) return running;
  const p = (async () => {
    const d = await db();
    const cached = (await d.get('lyrics', key)) as StoredLyrics | undefined;
    if (cached?.manual) return cached;
    const fresh = cached && (cached.v ?? 1) >= CACHE_VERSION && (cached.found || Date.now() - cached.fetchedAt < NOT_FOUND_RETRY_MS);
    if (cached && !force && (fresh || !navigator.onLine)) return cached;
    if (!navigator.onLine) return cached ?? build(key, null, null);

    let result: StoredLyrics;
    const lrc = await fromLrclib(track);
    if (lrc?.instrumental) result = build(key, null, null, { instrumental: true, found: true, source: 'LRCLIB' });
    else if (lrc && (lrc.syncedLyrics || lrc.plainLyrics)) {
      result = build(key, lrc.syncedLyrics ? parseLrc(lrc.syncedLyrics) : null, lrc.plainLyrics ?? null, { source: 'LRCLIB' });
    } else {
      const yt = await fromYoutubeMusic(track);
      const plain = yt ? null : await fromLyricsOvh(track);
      result = yt ? build(key, null, yt.text, { source: yt.source }) : build(key, null, plain, { source: plain ? 'lyrics.ovh' : undefined });
    }
    await d.put('lyrics', result);
    return result;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Saves lyrics typed or pasted by the user. LRC ("[01:23.45] line") becomes synced lyrics. */
export async function saveManualLyrics(track: Track, text: string) {
  const key = lyricsKey(track);
  const d = await db();
  const trimmed = text.trim();
  if (!trimmed) {
    await d.delete('lyrics', key);
    return null;
  }
  const lyrics = isLrc(trimmed)
    ? build(key, parseLrc(trimmed), trimmed.replace(/\[[^\]]*\]/g, '').replace(/\n{3,}/g, '\n\n').trim(), { manual: true, source: 'You' })
    : build(key, null, trimmed, { manual: true, source: 'You' });
  await d.put('lyrics', lyrics);
  return lyrics;
}

/** Index of the line that should be highlighted at `time`. */
export function activeLine(lines: LyricLine[], time: number) {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= time + 0.15) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}
