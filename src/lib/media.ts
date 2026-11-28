/**
 * On-device media storage (audio files + artwork) in the Cache API.
 *
 * Files are stored under synthetic same-origin URLs: <app>/__media__/<key>.
 * When the service worker controls the page, <audio src> points straight at
 * that URL and the worker answers with proper 206 Range responses (required
 * by iOS Safari). Without a worker (dev mode, first load) we fall back to
 * blob: URLs read from the same cache.
 */

const MEDIA_CACHE = 'evon-media'; // must match src/sw.js
const BASE = new URL(import.meta.env.BASE_URL, location.href);

export const audioKey = (trackId: string) => `audio/${encodeURIComponent(trackId)}`;
export const artKey = (trackId: string) => `art/${encodeURIComponent(trackId)}`;

export function mediaUrl(key: string) {
  return new URL(`__media__/${key}`, BASE).href;
}

const hasCaches = typeof caches !== 'undefined';

export async function putMedia(key: string, data: Blob, contentType?: string) {
  if (!hasCaches) throw new Error('This browser does not support offline storage (Cache API).');
  const cache = await caches.open(MEDIA_CACHE);
  await cache.put(
    mediaUrl(key),
    new Response(data, {
      headers: {
        'Content-Type': contentType || data.type || 'application/octet-stream',
        'Content-Length': String(data.size),
      },
    }),
  );
  blobUrls.delete(key);
}

export async function hasMedia(key: string) {
  if (!hasCaches) return false;
  const cache = await caches.open(MEDIA_CACHE);
  return !!(await cache.match(mediaUrl(key)));
}

export async function deleteMedia(key: string) {
  if (!hasCaches) return;
  const cache = await caches.open(MEDIA_CACHE);
  await cache.delete(mediaUrl(key));
  const url = blobUrls.get(key);
  if (url) URL.revokeObjectURL(url);
  blobUrls.delete(key);
}

export async function clearAllMedia() {
  if (!hasCaches) return;
  await caches.delete(MEDIA_CACHE);
  blobUrls.forEach((u) => URL.revokeObjectURL(u));
  blobUrls.clear();
}

const blobUrls = new Map<string, string>();

/** URL that <audio>/<img> can load for a stored media key. */
export async function playableMediaUrl(key: string): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    return mediaUrl(key);
  }
  const existing = blobUrls.get(key);
  if (existing) return existing;
  if (!hasCaches) return null;
  const cache = await caches.open(MEDIA_CACHE);
  const res = await cache.match(mediaUrl(key));
  if (!res) return null;
  const url = URL.createObjectURL(await res.blob());
  blobUrls.set(key, url);
  return url;
}

/**
 * Downloads a remote file into the media cache, reporting progress (0..1).
 * The remote server must allow CORS for the app's origin.
 */
export async function downloadToMedia(
  url: string,
  key: string,
  onProgress?: (p: number) => void,
  signal?: AbortSignal,
) {
  const res = await fetch(url, { signal, mode: 'cors' });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const type = res.headers.get('Content-Type') || 'application/octet-stream';
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!res.body || !total || !onProgress) {
    const blob = await res.blob();
    await putMedia(key, blob, type);
    onProgress?.(1);
    return blob.size;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(0.99, received / total));
  }
  const blob = new Blob(chunks as BlobPart[], { type });
  await putMedia(key, blob, type);
  onProgress(1);
  return blob.size;
}

export async function storageInfo() {
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : undefined;
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  return { usage: est?.usage ?? 0, quota: est?.quota ?? 0, persisted };
}

export async function requestPersistence() {
  if (!navigator.storage?.persist) return false;
  return navigator.storage.persist();
}

export function formatBytes(n: number) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${u[i]}`;
}
