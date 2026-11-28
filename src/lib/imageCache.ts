/**
 * Persistent cover cache. Remote artwork (iTunes, Internet Archive, Audius) is fetched
 * once, stored with the Cache API and served from disk afterwards, so covers are not
 * downloaded again on every launch and also show offline. Works the same in the
 * browser, the PWA and the native apps (which have no service worker).
 *
 * Hosts that refuse CORS cannot be stored; those images keep loading normally
 * (the browser's HTTP cache still helps).
 */
import { useEffect, useState } from 'react';

const CACHE = 'tune-covers-v1';
const MAX_ENTRIES = 2000;

/** url → object URL for covers already read this session (no flicker on re-render). */
const ready = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();
const uncachable = new Set<string>();

const isRemote = (url: string) => /^https?:/.test(url);
const supported = () => typeof caches !== 'undefined';

async function load(url: string): Promise<string> {
  try {
    const cache = await caches.open(CACHE);
    let res = await cache.match(url);
    if (!res) {
      const net = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!net.ok || !(net.headers.get('content-type') ?? '').startsWith('image/')) throw new Error('not an image');
      await cache.put(url, net.clone());
      res = net;
    }
    const objectUrl = URL.createObjectURL(await res.blob());
    ready.set(url, objectUrl);
    return objectUrl;
  } catch {
    uncachable.add(url); // CORS refused or offline: use the plain URL
    return url;
  } finally {
    inflight.delete(url);
  }
}

/** Resolves a cover URL to a cached copy (object URL), or the URL itself when it cannot be cached. */
export function cachedImage(url: string): Promise<string> {
  if (!isRemote(url) || !supported() || uncachable.has(url)) return Promise.resolve(url);
  const hit = ready.get(url);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(url);
  if (!p) {
    p = load(url);
    inflight.set(url, p);
  }
  return p;
}

/**
 * React hook: the cached src for a cover. `pending` is true only while the cache is
 * being read, so callers can hold the slot instead of starting a network download.
 */
export function useCachedImage(url: string | null | undefined): { src: string | null; pending: boolean } {
  const immediate = !url ? null : !isRemote(url) || !supported() || uncachable.has(url) ? url : ready.get(url) ?? null;
  const [state, setState] = useState<{ url: string | null | undefined; src: string | null }>({ url, src: immediate });
  const current = state.url === url ? state.src : immediate;

  useEffect(() => {
    if (!url || current) return;
    let alive = true;
    void cachedImage(url).then((src) => alive && setState({ url, src }));
    return () => {
      alive = false;
    };
  }, [url, current]);

  return { src: current, pending: !!url && !current };
}

/** Keeps the cache bounded (oldest entries go first). Run once at startup, off the critical path. */
export async function trimImageCache() {
  if (!supported()) return;
  try {
    const cache = await caches.open(CACHE);
    const keys = await cache.keys();
    const extra = keys.length - MAX_ENTRIES;
    for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
  } catch {
    /* ignore */
  }
}
