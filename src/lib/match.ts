import { normalizePersian } from './persian';
import type { TrackMeta } from './types';

/**
 * Fuzzy matching between "what a platform says a song is" (title / artist /
 * duration / ISRC) and a candidate track from a music source.
 */

const NOISE = [
  /\s*[([](?:feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]/gi,
  /\s*[-–]\s*(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?$/gi,
  /\s*[([](?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?[)\]]/gi,
  /\s*[([](?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|lyric video|visualizer|hd|hq|4k)[)\]]/gi,
  /\s*[-–]\s*(?:radio edit|single version|explicit|clean)$/gi,
  /\s*[([](?:radio edit|single version|explicit|clean)[)\]]/gi,
];

export function normalize(s: string | undefined) {
  if (!s) return '';
  let out = normalizePersian(s);
  for (const re of NOISE) out = out.replace(re, '');
  return out
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // diacritics
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Splits "A, B & C feat. D" into individual normalized artist names. */
export function splitArtists(s: string | undefined) {
  if (!s) return [];
  return s
    .split(/\s*(?:,|;|&|\/|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing|\bwith|\band\b)\s*/i)
    .map(normalize)
    .filter(Boolean);
}

function bigrams(s: string) {
  const t = s.replace(/\s+/g, ' ');
  const out = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Sørensen–Dice similarity on character bigrams, 0..1 */
export function similarity(a: string, b: string) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  A.forEach((n, g) => (inter += Math.min(n, B.get(g) ?? 0)));
  return (2 * inter) / (a.length - 1 + (b.length - 1));
}

function artistScore(a: string | undefined, b: string | undefined) {
  const A = splitArtists(a);
  const B = splitArtists(b);
  if (!A.length || !B.length) return 0.5; // unknown: neutral
  let best = 0;
  for (const x of A) for (const y of B) best = Math.max(best, similarity(x, y));
  return best;
}

/**
 * Score how likely `candidate` is the same recording as `wanted`, 0..1.
 * Returns 0 when it is clearly not the same song.
 */
export function matchScore(wanted: TrackMeta, candidate: TrackMeta) {
  if (wanted.isrc && candidate.isrc && wanted.isrc.toUpperCase() === candidate.isrc.toUpperCase()) return 1;

  const title = similarity(normalize(wanted.title), normalize(candidate.title));
  if (title < 0.75) return 0;

  const artist = artistScore(wanted.artist, candidate.artist);
  if (artist < 0.5) return 0;

  let durationScore = 0.5;
  if (wanted.duration && candidate.duration) {
    const diff = Math.abs(wanted.duration - candidate.duration);
    if (diff > 8) return 0; // different edit / live version
    durationScore = diff <= 3 ? 1 : 0.6;
  }

  return title * 0.6 + artist * 0.3 + durationScore * 0.1;
}

export const MATCH_THRESHOLD = 0.78;

export function bestMatch<T extends TrackMeta>(wanted: TrackMeta, candidates: T[]): T | null {
  let best: T | null = null;
  let bestScore = MATCH_THRESHOLD;
  for (const c of candidates) {
    const s = matchScore(wanted, c);
    if (s > bestScore || (s === 1 && bestScore < 1)) {
      best = c;
      bestScore = s;
    }
  }
  return best;
}

/** Simple relevance for free-text search over title / artist / album. */
export function searchScore(query: string, t: TrackMeta) {
  const q = normalize(query);
  if (!q) return 0;
  const hay = `${normalize(t.title)} ${normalize(t.artist)} ${normalize(t.album)}`;
  const words = q.split(' ');
  if (!words.every((w) => hay.includes(w))) return 0;
  const title = normalize(t.title);
  return (title.startsWith(q) ? 3 : 0) + (title.includes(q) ? 2 : 0) + 1;
}
