import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { HistoryEntry, Lyrics, Playlist, Track } from './types';

interface EvonDB extends DBSchema {
  tracks: { key: string; value: Track };
  playlists: { key: string; value: Playlist };
  history: { key: number; value: HistoryEntry; indexes: { byTime: number } };
  lyrics: { key: string; value: Lyrics };
  kv: { key: string; value: unknown };
}

let dbPromise: Promise<IDBPDatabase<EvonDB>> | null = null;

export function db() {
  if (!dbPromise) {
    dbPromise = openDB<EvonDB>('evon', 1, {
      upgrade(database) {
        database.createObjectStore('tracks', { keyPath: 'id' });
        database.createObjectStore('playlists', { keyPath: 'id' });
        const history = database.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
        history.createIndex('byTime', 'playedAt');
        database.createObjectStore('lyrics', { keyPath: 'key' });
        database.createObjectStore('kv');
      },
    });
  }
  return dbPromise;
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('kv', key)) as T | undefined;
}

export async function kvSet(key: string, value: unknown) {
  await (await db()).put('kv', value, key);
}

export async function addHistory(trackId: string, track?: Track) {
  const d = await db();
  const entry = { trackId, playedAt: Date.now(), track };
  await d.add('history', entry);
  // the live taste (Home, Remix) listens for this instead of re-reading the whole history
  window.dispatchEvent(new CustomEvent('tune:history', { detail: entry }));
  // keep history bounded
  const count = await d.count('history');
  if (count > 2000) {
    const tx = d.transaction('history', 'readwrite');
    let cursor = await tx.store.index('byTime').openCursor();
    let toDelete = count - 2000;
    while (cursor && toDelete-- > 0) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  }
}

export async function recentHistory(limit = 200): Promise<HistoryEntry[]> {
  const d = await db();
  const out: HistoryEntry[] = [];
  let cursor = await d.transaction('history').store.index('byTime').openCursor(null, 'prev');
  while (cursor && out.length < limit) {
    out.push(cursor.value);
    cursor = await cursor.continue();
  }
  return out;
}

export const uid = () =>
  (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
