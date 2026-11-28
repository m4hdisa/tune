/**
 * Finds album artwork for songs whose source has none (Internet Archive uploads,
 * local files without embedded covers) using Apple's free iTunes Search API.
 * Results, including "nothing found", are cached in memory and IndexedDB, and
 * requests are throttled to stay well under the API's rate limit.
 */
import { kvGet, kvSet } from './db';
import { matchScore, normalize } from './match';
import { detectKnownArtist, expandQuery } from './persian';

interface ItunesSong {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
}

const memory = new Map<string, Promise<string | null>>();
const queue: (() => Promise<void>)[] = [];
let running = 0;
const MAX_PARALLEL = 2;
const GAP_MS = 350;

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.shift()!;
    running++;
    void job().finally(() => setTimeout(() => {
      running--;
      pump();
    }, GAP_MS));
  }
}

const schedule = <T>(fn: () => Promise<T>) =>
  new Promise<T>((resolve, reject) => {
    queue.push(() => fn().then(resolve, reject));
    pump();
  });

const keyFor = (title: string, artist: string) => `art2:${normalize(artist)}|${normalize(title)}`;

/** Strips upload junk so the search term is just "artist title". */
function searchTerm(title: string, artist: string) {
  const clean = (s: string) =>
    s
      .replace(/[([][^)\]]*[)\]]/g, ' ')
      .replace(/\bw{3}\.\S+/gi, ' ')
      .replace(/\b(www\.)?[\w-]+\.(com|ir|net|org)\b/gi, ' ')
      .replace(/wikisong\d*|kbps|official|audio|video/gi, ' ')
      .replace(/[_|/\\-]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  // Persian names: iTunes indexes most Persian artists under their Latin name
  const latinArtist = expandQuery(artist).find((a) => !/[؀-ۿ]/.test(a)) ?? artist;
  return clean(`${latinArtist} ${title}`).slice(0, 80);
}

async function search(title: string, artist: string, duration?: number): Promise<string | null> {
  const term = searchTerm(title, artist);
  if (term.length < 3) return null;
  const res = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term, media: 'music', entity: 'song', limit: '8' })}`);
  if (!res.ok) throw new Error(`iTunes ${res.status}`);
  const { results = [] } = (await res.json()) as { results?: ItunesSong[] };
  const wanted = { title, artist: detectKnownArtist(artist) ?? artist, duration };
  let best: ItunesSong | null = null;
  let bestScore = 0.6;
  for (const r of results) {
    if (!r.artworkUrl100 || !r.trackName) continue;
    const s = matchScore(wanted, { title: r.trackName, artist: r.artistName ?? '', duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : undefined });
    if (s > bestScore) {
      best = r;
      bestScore = s;
    }
  }
  // same artist, different song: still a better cover than a placeholder
  if (!best && results[0]?.artworkUrl100 && normalize(results[0].artistName).includes(normalize(wanted.artist).split(' ')[0] || '\u0000')) {
    best = results[0];
  }
  return best?.artworkUrl100 ? best.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.') : null;
}

/** Artwork URL for a song, or null. Safe to call for every row; work is cached and throttled. */
export function lookupArtwork(meta: { title: string; artist: string; duration?: number }): Promise<string | null> {
  if (!meta.title) return Promise.resolve(null);
  const key = keyFor(meta.title, meta.artist);
  const cached = memory.get(key);
  if (cached) return cached;
  const p = (async () => {
    const stored = await kvGet<{ url: string | null; at: number }>(key);
    // retry misses after a week
    if (stored && (stored.url || Date.now() - stored.at < 7 * 864e5)) return stored.url;
    if (!navigator.onLine) return null;
    try {
      const url = await schedule(() => search(meta.title, meta.artist, meta.duration));
      await kvSet(key, { url, at: Date.now() });
      return url;
    } catch {
      return null; // rate limited / offline: try again next session
    }
  })();
  memory.set(key, p);
  return p;
}
