import { createStore } from './store';
import type { Playlist, Track } from './types';

export interface LibraryState {
  loaded: boolean;
  tracks: Record<string, Track>;
  playlists: Record<string, Playlist>;
}

/** In-memory mirror of the IndexedDB library. Mutate only via lib/library.ts. */
export const libraryStore = createStore<LibraryState>({ loaded: false, tracks: {}, playlists: {} });

export const allTracks = () => Object.values(libraryStore.get().tracks);
export const getTrack = (id: string | undefined) => (id ? libraryStore.get().tracks[id] : undefined);
