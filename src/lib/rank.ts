import { libraryStore } from './libraryState';
import { searchScore } from './match';
import { isPersianContent } from './persian';
import { getSources } from '../sources/registry';
import type { Track } from './types';

/**
 * Orders search results from all sources together:
 *  1. Songs that have every word of the query in their title / artist / album: the song asked for
 *     comes first whichever source has it (a SoundCloud-only song used to sink under thirty YouTube
 *     hits that were only Persian, 2026-12-05)
 *  2. Persian content (Persian script or a known Persian singer)
 *  3. Songs already in your library / on this device
 *  4. Popularity (plays on Audius, downloads on Internet Archive, listeners on radio)
 *  5. How well the text matches the query
 */
/** persianIntent: the user typed Persian, so close matches count as Persian content even when titled in Finglish. */
export function rankTracks(queries: string[], tracks: Track[], persianIntent = false): Track[] {
  const library = libraryStore.get().tracks;
  // Source priority follows the order in Settings: sources higher up in the
  // list (YouTube first by default) get a boost, so their results lead.
  const order = new Map(getSources().map((s, i, arr) => [s.id, (arr.length - 1 - i) * 1.5]));
  const seen = new Set<string>();
  return tracks
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    .map((t) => {
      const relevance = Math.max(0, ...queries.map((q) => searchScore(q, t)));
      const persian = t.extra?.persian === true || isPersianContent(t.title, t.artist, t.album) || (persianIntent && relevance >= 0.6);
      const popularity = Math.log10(1 + Math.max(0, Number(t.extra?.popularity) || 0));
      const owned = t.sourceId === 'local' || !!library[t.id];
      const priority = order.get(t.sourceId) ?? 0;
      const score = (relevance > 0 ? 10 + relevance * 2 : 1) + (persian ? 4 : 0) + (owned ? 3 : 0) + popularity * 0.9 + priority;
      return { t, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(({ t }) => t);
}
