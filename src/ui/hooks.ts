import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Track } from '../lib/types';
import { lookupArtwork } from '../lib/artwork';
import { useCachedImage } from '../lib/imageCache';
import { artworkUrl } from '../player/player';

/** Resolves a track's artwork (remote URL or on-device file) to an <img> src. */
export function useArtwork(track: Pick<Track, 'artworkKey'> | undefined) {
  // Internet Archive auto thumbnails are generated waveforms, not covers: treat as missing
  // (older library entries still carry them) so the iTunes lookup can find the real one.
  const raw = track?.artworkKey;
  const key = raw && raw.includes('archive.org/services/img/') ? undefined : raw;
  const [url, setUrl] = useState<string | null>(() =>
    key && /^(https?:|blob:|data:|\.\/|\/)/.test(key) ? key : null,
  );
  useEffect(() => {
    let alive = true;
    if (!key) {
      setUrl(null);
      return;
    }
    void artworkUrl({ artworkKey: key }).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [key]);
  return url;
}

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export function formatTime(sec: number | undefined) {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export function formatTotal(sec: number) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Like useArtwork, but falls back to the iTunes cover lookup (as Cover does) when the track has none. */
export function useDisplayArtwork(track: Track | undefined) {
  const own = useArtwork(track);
  const [found, setFound] = useState<string | null>(null);
  const live = !!track?.extra?.live;
  useEffect(() => {
    setFound(null);
    if (own || live || !track?.title) return;
    let alive = true;
    void lookupArtwork({ title: track.title, artist: track.artist, duration: track.duration }).then((u) => alive && setFound(u));
    return () => {
      alive = false;
    };
  }, [own, live, track?.title, track?.artist]);
  return useCachedImage(own ?? found).src;
}
