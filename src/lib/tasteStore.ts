import { recentHistory } from './db';
import { libraryStore } from './libraryState';
import { createStore, useStore } from './store';
import { buildTaste, type Taste } from './taste';
import type { HistoryEntry } from './types';

/**
 * One live picture of what this person listens to, shared by Home and Remix.
 *
 * The history is read from the database once, then kept up to date in memory: every play the player
 * logs (after 30 seconds of listening), every like or library change and every search recomputes the
 * taste a moment later. Pages that show recommendations read it from here, so they follow the
 * listening without a reload.
 */

export const SEARCHES_KEY = 'evon:recent-searches';

/** Newest first, at most 2000 entries; null until the database has been read. */
export const historyStore = createStore<HistoryEntry[] | null>(null);
export const tasteStore = createStore<Taste | null>(null);

const readSearches = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(SEARCHES_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

let started = false;
let timer = 0;

function recompute() {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const history = historyStore.get();
    if (!history) return;
    const next = buildTaste(history, libraryStore.get().tracks, readSearches());
    // same picture → keep the old object, so nothing re-renders for nothing
    const prev = tasteStore.get();
    if (prev && prev.signature === next.signature && prev.artists.length === next.artists.length && prev.now.length === next.now.length) return;
    tasteStore.set(next);
  }, 250);
}

/** Tell the taste a search was made (the Search page saves them). */
export function searchesChanged() {
  recompute();
}

function start() {
  if (started) return;
  started = true;
  void recentHistory(2000).then((h) => {
    // plays logged while the database was being read come first
    historyStore.set((cur) => {
      const early = cur ?? [];
      const key = (x: HistoryEntry) => `${x.trackId}@${x.playedAt}`;
      const have = new Set(early.map(key));
      return [...early, ...h.filter((x) => !have.has(key(x)))].slice(0, 2000);
    });
    recompute();
  });
  window.addEventListener('tune:history', (e) => {
    const entry = (e as CustomEvent<HistoryEntry>).detail;
    historyStore.set((cur) => [entry, ...(cur ?? [])].slice(0, 2000));
    recompute();
  });
  // another tab or window searched
  window.addEventListener('storage', (e) => e.key === SEARCHES_KEY && recompute());
  let tracks = libraryStore.get().tracks;
  libraryStore.subscribe(() => {
    const next = libraryStore.get().tracks;
    if (next === tracks) return;
    tracks = next;
    recompute();
  });
}

export function useTaste(): Taste | null {
  start();
  return useStore(tasteStore);
}

export function useHistory(): HistoryEntry[] | null {
  start();
  return useStore(historyStore);
}
