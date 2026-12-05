import { getSource, getSources } from '../sources/registry';
import { db, uid } from './db';
import { allTracks, libraryStore } from './libraryState';
import { artKey, audioKey, deleteMedia, downloadToMedia, putMedia } from './media';
import { settingsStore } from './settings';
import { createStore } from './store';
import { errorText, toast } from './toast';
import type { ImportOrigin, Playlist, PlaylistItem, Track, TrackMeta } from './types';

export { libraryStore, allTracks, getTrack } from './libraryState';

/* ───────────────────────── loading ───────────────────────── */

export async function loadLibrary() {
  const d = await db();
  const [tracks, playlists] = await Promise.all([d.getAll('tracks'), d.getAll('playlists')]);
  libraryStore.set({
    loaded: true,
    tracks: Object.fromEntries(tracks.map((t) => [t.id, t])),
    playlists: Object.fromEntries(playlists.map((p) => [p.id, p])),
  });
  void purgeDemoData();
}

/**
 * Early builds shipped a "Demo catalog" of synthesized sample songs. It is gone now;
 * remove any of its songs still in the library (and from playlists) so only real music shows.
 */
async function purgeDemoData() {
  const isDemo = (id?: string) => !!id && id.startsWith('demo:');
  const { tracks, playlists } = libraryStore.get();
  const demoIds = Object.keys(tracks).filter(isDemo);
  for (const id of demoIds) await deleteTrack(id);
  for (const p of Object.values(playlists)) {
    const items = p.items.filter((it) => !isDemo(it.trackId));
    if (items.length !== p.items.length) await updatePlaylist(p.id, { items });
  }
}

/* ───────────────────────── tracks ───────────────────────── */

export async function upsertTracks(tracks: Track[]) {
  if (!tracks.length) return;
  const d = await db();
  const tx = d.transaction('tracks', 'readwrite');
  await Promise.all([...tracks.map((t) => tx.store.put(t)), tx.done]);
  libraryStore.set((s) => ({ ...s, tracks: { ...s.tracks, ...Object.fromEntries(tracks.map((t) => [t.id, t])) } }));
}

export async function updateTrack(id: string, patch: Partial<Track>) {
  const current = libraryStore.get().tracks[id];
  if (!current) return;
  await upsertTracks([{ ...current, ...patch }]);
}

/** Adds a source track (e.g. a search result) to the library if missing; returns the stored version. */
export async function ensureTrack(track: Track): Promise<Track> {
  const existing = libraryStore.get().tracks[track.id];
  if (existing) return existing;
  const stored = { ...track, addedAt: Date.now() };
  await upsertTracks([stored]);
  return stored;
}

export async function toggleLike(track: Track) {
  const t = await ensureTrack(track);
  const liked = !t.liked;
  await updateTrack(t.id, { liked });
  // "Download liked songs" setting: liking a song also saves it for offline
  if (liked && !t.offline && settingsStore.get().autoDownloadLiked) downloadTracks([{ ...t, liked }]);
}

export async function deleteTrack(id: string) {
  const d = await db();
  await d.delete('tracks', id);
  await Promise.all([deleteMedia(audioKey(id)), deleteMedia(artKey(id))]);
  libraryStore.set((s) => {
    const tracks = { ...s.tracks };
    delete tracks[id];
    return { ...s, tracks };
  });
}

/* ───────────────────────── local files ───────────────────────── */

const AUDIO_EXT = /\.(mp3|m4a|aac|mp4|ogg|oga|opus|webm|flac|wav|aif|aiff|alac)$/i;

function guessType(name: string, fallback: string) {
  if (fallback) return fallback;
  const ext = name.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', mp4: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg',
    opus: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff',
  };
  return map[ext ?? ''] ?? 'application/octet-stream';
}

/** "01 - Artist - Title.mp3" → { artist, title } */
function metaFromFilename(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/^\d{1,3}[\s._-]+/, '').trim();
  const parts = base.split(/\s+[-–]\s+/);
  if (parts.length >= 2) return { artist: parts[0], title: parts.slice(1).join(' - ') };
  return { artist: 'Unknown artist', title: base };
}

function durationViaAudio(file: Blob): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v?: number) => {
      URL.revokeObjectURL(url);
      resolve(v && Number.isFinite(v) ? v : undefined);
    };
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done();
    setTimeout(() => done(), 8000);
    a.src = url;
  });
}

export async function importLocalFiles(files: File[], onProgress?: (done: number, total: number) => void) {
  const audio = files.filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name));
  const existingKeys = new Set(allTracks().map((t) => t.fileKey).filter(Boolean));
  const { parseBlob } = await import('music-metadata');
  const added: Track[] = [];
  let skipped = 0;

  for (let i = 0; i < audio.length; i++) {
    const file = audio[i];
    onProgress?.(i, audio.length);
    const fileKey = `${file.name}|${file.size}`;
    if (existingKeys.has(fileKey)) {
      skipped++;
      continue;
    }
    const id = `local:${uid()}`;
    let meta: TrackMeta = metaFromFilename(file.name);
    let picture: { data: Uint8Array; format: string } | undefined;
    try {
      const parsed = await parseBlob(file, { duration: false, skipCovers: false });
      const c = parsed.common;
      meta = {
        title: c.title || meta.title,
        artist: c.artist || c.artists?.join(', ') || c.albumArtist || meta.artist,
        album: c.album,
        duration: parsed.format.duration,
        isrc: c.isrcs?.[0],
      };
      if (c.picture?.[0]) picture = c.picture[0];
    } catch {
      /* unreadable tags: keep filename metadata */
    }
    if (!meta.duration) meta.duration = await durationViaAudio(file);

    try {
      await putMedia(audioKey(id), file, guessType(file.name, file.type));
      let artworkKey: string | undefined;
      if (picture) {
        await putMedia(artKey(id), new Blob([picture.data as BlobPart], { type: picture.format }), picture.format);
        artworkKey = artKey(id);
      }
      const track: Track = {
        ...meta,
        id,
        sourceId: 'local',
        sourceTrackId: id.slice(6),
        artworkKey,
        offline: true,
        addedAt: Date.now() + i, // keep file order stable
        fileKey,
      };
      added.push(track);
      existingKeys.add(fileKey);
      if (added.length % 10 === 0) await upsertTracks(added.slice(-10));
    } catch (err) {
      toast(`Could not store ${file.name}: ${errorText(err)}`);
    }
  }
  await upsertTracks(added.slice(added.length - (added.length % 10)));
  onProgress?.(audio.length, audio.length);

  if (added.length) void rematchMissing();
  return { added: added.length, skipped, ignored: files.length - audio.length };
}

/* ───────────────────────── matching ───────────────────────── */

/** Asks every enabled source, in priority order, for a playable version of `meta`. */
export async function findPlayable(meta: TrackMeta): Promise<Track | null> {
  for (const source of getSources()) {
    try {
      const hit = await source.match(meta);
      if (hit) return hit;
    } catch (err) {
      console.warn(`[match] ${source.name}:`, err);
    }
  }
  return null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/* ───────────────────────── playlists ───────────────────────── */

async function savePlaylist(p: Playlist) {
  await (await db()).put('playlists', p);
  libraryStore.set((s) => ({ ...s, playlists: { ...s.playlists, [p.id]: p } }));
}

export function trackToMeta(t: Track): TrackMeta {
  const artwork = t.artworkKey?.startsWith('http') ? t.artworkKey : undefined;
  return { title: t.title, artist: t.artist, album: t.album, duration: t.duration, isrc: t.isrc, artwork };
}

export async function createPlaylist(name: string, tracks: Track[] = [], origin: ImportOrigin = 'manual') {
  for (const t of tracks) await ensureTrack(t);
  const now = Date.now();
  const p: Playlist = {
    id: uid(),
    name: name.trim() || 'New playlist',
    items: tracks.map((t) => ({ key: uid(), meta: trackToMeta(t), trackId: t.id })),
    origin,
    createdAt: now,
    updatedAt: now,
  };
  await savePlaylist(p);
  return p;
}

/** The library playlist saved from this YouTube playlist id, if any. */
export function youtubePlaylistIn(ref: string, origin: ImportOrigin = 'youtube'): Playlist | undefined {
  return Object.values(libraryStore.get().playlists).find((p) => p.origin === origin && p.originRef === ref);
}

/**
 * Saves a YouTube playlist into the library as it is: its songs already play from YouTube, so nothing is
 * matched. Saving the same playlist again refreshes the one saved before (new songs in, order updated)
 * instead of making a copy. Songs YouTube marks unavailable are left out.
 */
export async function saveYoutubePlaylist(
  name: string,
  tracks: Track[],
  opts: { ref: string; coverUrl?: string; description?: string; origin?: ImportOrigin },
): Promise<{ playlist: Playlist; added: number; skipped: number; updated: boolean }> {
  const origin = opts.origin ?? 'youtube';
  const seen = new Set<string>();
  const playable = tracks.filter((t) => !t.extra?.blocked && !seen.has(t.id) && seen.add(t.id));
  for (const t of playable) await ensureTrack(t);
  const items = playable.map((t) => ({ key: uid(), meta: trackToMeta(t), trackId: t.id }) satisfies PlaylistItem);
  const before = youtubePlaylistIn(opts.ref, origin);
  const now = Date.now();
  const p: Playlist = before
    ? { ...before, name: before.name || name, description: opts.description ?? before.description, coverUrl: opts.coverUrl ?? before.coverUrl, items, updatedAt: now }
    : {
        id: uid(),
        name: name.trim() || (origin === 'soundcloud' ? 'SoundCloud playlist' : 'YouTube playlist'),
        description: opts.description,
        items,
        origin,
        originRef: opts.ref,
        coverUrl: opts.coverUrl,
        createdAt: now,
        updatedAt: now,
      };
  await savePlaylist(p);
  return { playlist: p, added: items.length, skipped: tracks.length - items.length, updated: !!before };
}

export async function updatePlaylist(id: string, patch: Partial<Playlist>) {
  const p = libraryStore.get().playlists[id];
  if (!p) return;
  await savePlaylist({ ...p, ...patch, updatedAt: Date.now() });
}

export async function deletePlaylist(id: string) {
  await (await db()).delete('playlists', id);
  libraryStore.set((s) => {
    const playlists = { ...s.playlists };
    delete playlists[id];
    return { ...s, playlists };
  });
}

export async function addToPlaylist(id: string, tracks: Track[]) {
  const p = libraryStore.get().playlists[id];
  if (!p) return;
  for (const t of tracks) await ensureTrack(t);
  const items: PlaylistItem[] = tracks.map((t) => ({ key: uid(), meta: trackToMeta(t), trackId: t.id }));
  await updatePlaylist(id, { items: [...p.items, ...items] });
}

export async function removeFromPlaylist(id: string, key: string) {
  const p = libraryStore.get().playlists[id];
  if (!p) return;
  await updatePlaylist(id, { items: p.items.filter((i) => i.key !== key) });
}

export async function moveInPlaylist(id: string, from: number, to: number) {
  const p = libraryStore.get().playlists[id];
  if (!p || to < 0 || to >= p.items.length) return;
  const items = [...p.items];
  const [it] = items.splice(from, 1);
  items.splice(to, 0, it);
  await updatePlaylist(id, { items });
}

/** Tracks a playlist can play right now (matched items whose track still exists). */
export function playableItems(p: Playlist): Track[] {
  const tracks = libraryStore.get().tracks;
  return p.items.map((i) => (i.trackId ? tracks[i.trackId] : undefined)).filter((t): t is Track => !!t);
}

export const isMissing = (item: PlaylistItem) => !item.trackId || !libraryStore.get().tracks[item.trackId];

/**
 * Creates a playlist from imported metadata, matching every song against the
 * enabled sources. Songs nobody has stay in the playlist as "missing".
 */
export async function importPlaylist(
  name: string,
  metas: TrackMeta[],
  origin: ImportOrigin,
  opts: { ref?: string; coverUrl?: string; description?: string; onProgress?: (done: number, total: number) => void } = {},
) {
  let done = 0;
  const items = await mapLimit(metas, 4, async (meta) => {
    const hit = await findPlayable(meta);
    if (hit) await ensureTrack(hit);
    opts.onProgress?.(++done, metas.length);
    return { key: uid(), meta, trackId: hit?.id } satisfies PlaylistItem;
  });
  const now = Date.now();
  const p: Playlist = {
    id: uid(),
    name,
    description: opts.description,
    items,
    origin,
    originRef: opts.ref,
    coverUrl: opts.coverUrl,
    createdAt: now,
    updatedAt: now,
  };
  await savePlaylist(p);
  return { playlist: p, matched: items.filter((i) => i.trackId).length, missing: items.filter((i) => !i.trackId).length };
}

let rematching: Promise<number> | null = null;

/** Tries again to find every missing playlist song (after adding files or a new source). */
export function rematchMissing(onProgress?: (done: number, total: number) => void) {
  rematching ??= (async () => {
    const playlists = Object.values(libraryStore.get().playlists);
    const todo = playlists.flatMap((p) => p.items.filter(isMissing).map((item) => ({ p, item })));
    let found = 0;
    let done = 0;
    const results = await mapLimit(todo, 4, async ({ item }) => {
      const hit = await findPlayable(item.meta);
      if (hit) await ensureTrack(hit);
      onProgress?.(++done, todo.length);
      return hit?.id;
    });
    const byKey = new Map(todo.map(({ item }, i) => [item.key, results[i]]));
    for (const p of playlists) {
      if (!p.items.some((i) => byKey.get(i.key))) continue;
      const fresh = libraryStore.get().playlists[p.id];
      if (!fresh) continue;
      const items = fresh.items.map((i) => {
        const id = byKey.get(i.key);
        if (id) found++;
        return id ? { ...i, trackId: id } : i;
      });
      await updatePlaylist(p.id, { items });
    }
    return found;
  })().finally(() => (rematching = null));
  return rematching;
}

/* ───────────────────────── offline downloads ───────────────────────── */

/** trackId → progress 0..1 (present while downloading) */
export const downloadsStore = createStore<Record<string, number>>({});

const setProgress = (id: string, p: number | null) =>
  downloadsStore.set((s) => {
    const next = { ...s };
    if (p === null) delete next[id];
    else next[id] = p;
    return next;
  });

const queue: Track[] = [];
let active = 0;
const MAX_PARALLEL = 2;

export function downloadTracks(tracks: Track[]) {
  const pending = downloadsStore.get();
  for (const t of tracks) {
    if (t.offline || pending[t.id] !== undefined) continue;
    const source = getSource(t.sourceId);
    if (!source?.capabilities.download) continue;
    setProgress(t.id, 0);
    queue.push(t);
  }
  pump();
}

function pump() {
  while (active < MAX_PARALLEL && queue.length) {
    const t = queue.shift()!;
    active++;
    void downloadOne(t).finally(() => {
      active--;
      pump();
    });
  }
}

async function downloadOne(track: Track) {
  try {
    const source = getSource(track.sourceId);
    if (!source) throw new Error('Source is disabled or removed');
    const stored = await ensureTrack(track);
    const url = source.getDownloadUrl ? await source.getDownloadUrl(stored) : await source.getStreamUrl(stored);
    await downloadToMedia(url, audioKey(stored.id), (p) => setProgress(stored.id, p));
    let artworkKey = stored.artworkKey;
    if (artworkKey?.startsWith('http')) {
      try {
        await downloadToMedia(artworkKey, artKey(stored.id));
        artworkKey = artKey(stored.id);
      } catch {
        /* artwork without CORS: keep the remote URL */
      }
    }
    await updateTrack(stored.id, { offline: true, artworkKey, extra: { ...stored.extra, remoteArtwork: stored.artworkKey } });
  } catch (err) {
    toast(`Download failed: ${track.title} — ${errorText(err)}`);
  } finally {
    setProgress(track.id, null);
  }
}

export async function removeDownload(track: Track) {
  if (track.sourceId === 'local') return; // the device copy IS the song
  await deleteMedia(audioKey(track.id));
  const remoteArt = track.extra?.remoteArtwork;
  if (track.artworkKey === artKey(track.id)) await deleteMedia(artKey(track.id));
  await updateTrack(track.id, {
    offline: false,
    artworkKey: typeof remoteArt === 'string' ? remoteArt : track.artworkKey === artKey(track.id) ? undefined : track.artworkKey,
  });
}
