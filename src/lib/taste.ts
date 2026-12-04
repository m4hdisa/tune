import { hasPersian, isPersianContent } from './persian';
import type { HistoryEntry, Track } from './types';

/**
 * What this person listens to, worked out on the device from their plays,
 * likes and searches. Home uses it to pick "For You" shelves and to put the
 * charts they care about first. Nothing leaves the device except the
 * YouTube lookups the shelves make.
 */

export type Genre = 'hiphop' | 'pop' | 'rock' | 'electronic' | 'latin' | 'jazz' | 'traditional' | 'chill';

const GENRE_WORDS: [Genre, RegExp][] = [
  ['hiphop', /\b(rap|hip ?hop|trap|drill|freestyle|cypher)\b|رپ|هیپ ?هاپ/i],
  ['pop', /\bpop\b|پاپ/i],
  ['rock', /\b(rock|metal|punk|grunge)\b|راک|متال/i],
  ['electronic', /\b(edm|house|techno|trance|electronic|remix|dance)\b|ریمیکس|الکترونیک/i],
  ['latin', /\b(latin|reggaeton|bachata|salsa)\b/i],
  ['jazz', /\bjazz\b|جاز/i],
  ['traditional', /\b(traditional|santoor|setar|avaz)\b|سنتی|آواز/i],
  ['chill', /\b(lo-?fi|chill|ambient|relax)\b|آرام/i],
];

/** "Travis Scott, Tyla" / "A feat. B" / "A & B" count for the first artist. */
export const primaryArtist = (artist: string) =>
  (artist.split(/\s*(?:,|،|&|\bfeat\.?|\bft\.?|\bx\b|•)\s*/i)[0] || artist).replace(/\s*-\s*topic$/i, '').trim();

export const normArtist = (s: string) => primaryArtist(s).toLowerCase().replace(/\s+/g, ' ').trim();

export interface TasteArtist {
  name: string;
  weight: number;
  /** Their songs this person played, most played first. */
  tracks: Track[];
}

export interface Taste {
  /** Long-term favourites: the last 60 days, recent plays counting more (half every two weeks), plus likes. */
  artists: TasteArtist[];
  /** What they are into right now: plays of the last 3 days only, half the weight every day. */
  now: TasteArtist[];
  /** Who recommendations start from: right-now artists first (new ones especially), then the favourites. */
  focus: TasteArtist[];
  /** The long-term part of the signature: changes slowly. */
  core: string;
  /** The right-now part: changes as soon as a new artist is being played. */
  fresh: string;
  /** Share of the listening that is Persian, 0…1. */
  persian: number;
  /** Strongest first. */
  genres: Genre[];
  /** Newest first. */
  searches: string[];
  /** Changes when the taste changes enough to rebuild the shelves. */
  signature: string;
  empty: boolean;
}

const DAY = 864e5;

export function buildTaste(history: HistoryEntry[], library: Record<string, Track>, searches: string[]): Taste {
  const now = Date.now();
  const artists = new Map<string, { name: string; weight: number; plays: Map<string, { t: Track; n: number }> }>();
  const genres = new Map<Genre, number>();
  let total = 0;
  let persian = 0;

  const add = (t: Track, w: number) => {
    if (t.extra?.live) return;
    total += w;
    if (isPersianContent(t.title, t.artist)) persian += w;
    const text = `${t.title} ${t.artist} ${t.album ?? ''}`;
    for (const [g, re] of GENRE_WORDS) if (re.test(text)) genres.set(g, (genres.get(g) ?? 0) + w);
    const name = primaryArtist(t.artist);
    if (!name || /^unknown artist$/i.test(name)) return;
    const key = normArtist(name);
    const a = artists.get(key) ?? { name, weight: 0, plays: new Map() };
    a.weight += w;
    const p = a.plays.get(t.id) ?? { t, n: 0 };
    p.n += w;
    a.plays.set(t.id, p);
    artists.set(key, a);
  };

  // plays: recent ones count more (half the weight every two weeks), the last 60 days only
  for (const h of history) {
    const age = now - h.playedAt;
    if (age > 60 * DAY) continue;
    const t = library[h.trackId] ?? h.track;
    if (t) add(t, Math.pow(0.5, age / (14 * DAY)));
  }
  // likes are a strong signal
  for (const t of Object.values(library)) if (t.liked) add(t, 2);

  // searches say what they are looking for, even before they play it
  for (const q of searches.slice(0, 10)) {
    const w = 1.5;
    total += w;
    if (hasPersian(q) || isPersianContent(q)) persian += w;
    for (const [g, re] of GENRE_WORDS) if (re.test(q)) genres.set(g, (genres.get(g) ?? 0) + w * 2);
  }

  const toList = (m: typeof artists) =>
    [...m.values()]
      .sort((x, y) => y.weight - x.weight)
      .map((a) => ({ name: a.name, weight: a.weight, tracks: [...a.plays.values()].sort((x, y) => y.n - x.n).map((p) => p.t) }));
  const list = toList(artists);

  // right now: the last three days, a day's half-life, so a new artist played a few times today leads
  const recentMap = new Map<string, { name: string; weight: number; plays: Map<string, { t: Track; n: number }> }>();
  for (const h of history) {
    const age = now - h.playedAt;
    if (age > 3 * DAY) continue;
    const t = library[h.trackId] ?? h.track;
    if (!t || t.extra?.live) continue;
    const name = primaryArtist(t.artist);
    if (!name || /^unknown artist$/i.test(name)) continue;
    const key = normArtist(name);
    const a = recentMap.get(key) ?? { name, weight: 0, plays: new Map() };
    const w = Math.pow(0.5, age / DAY);
    a.weight += w;
    const p = a.plays.get(t.id) ?? { t, n: 0 };
    p.n += w;
    a.plays.set(t.id, p);
    recentMap.set(key, a);
  }
  const nowList = toList(recentMap);

  // focus: two of right now (new names first, they are the news), then favourites, no repeats
  const longKeys = new Set(list.slice(0, 5).map((a) => normArtist(a.name)));
  const newNow = nowList.filter((a) => !longKeys.has(normArtist(a.name)));
  const focus: TasteArtist[] = [];
  const seen = new Set<string>();
  for (const a of [...newNow.slice(0, 2), ...nowList.slice(0, 2), ...list]) {
    const k = normArtist(a.name);
    if (seen.has(k) || !a.tracks.length) continue;
    seen.add(k);
    focus.push(a);
    if (focus.length >= 8) break;
  }

  const genreList = [...genres.entries()].sort((x, y) => y[1] - x[1]).map(([g]) => g);
  const persianShare = total ? persian / total : 0;
  const core = [list.slice(0, 3).map((a) => normArtist(a.name)).join('+'), genreList.slice(0, 2).join('+'), Math.round(persianShare * 4)].join('|');
  const fresh = [nowList.slice(0, 3).map((a) => normArtist(a.name)).sort().join('+'), searches.slice(0, 2).join('+')].join('|');
  return {
    artists: list,
    now: nowList,
    focus,
    core,
    fresh,
    persian: persianShare,
    genres: genreList,
    searches,
    signature: `${core}#${fresh}`,
    empty: !list.length && !searches.length,
  };
}
