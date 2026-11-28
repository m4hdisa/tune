/* Evon Music service worker.
 *
 * Built by the `evon-service-worker` plugin in vite.config.ts, which replaces
 * the placeholders below with the real file list and a content hash.
 *
 * Responsibilities:
 *  1. Precache the whole app shell so the app opens with no network.
 *  2. Serve downloaded audio and artwork from the media cache, answering
 *     HTTP Range requests with 206 Partial Content. Safari / iOS will not
 *     play (or seek in) audio served by a service worker without this.
 */

const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL_CACHE = `evon-shell-${VERSION}`;
const MEDIA_CACHE = 'evon-media'; // must match src/lib/media.ts — never versioned, holds user downloads
const MEDIA_PREFIX = '__media__/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.addAll(PRECACHE.map((path) => new Request(new URL(path, self.registration.scope), { cache: 'reload' }))),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('evon-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // lyrics APIs, remote sources: straight to network

  const scopePath = new URL(self.registration.scope).pathname;
  if (url.pathname.startsWith(scopePath + MEDIA_PREFIX)) {
    event.respondWith(serveMedia(request, url));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstShell(request));
    return;
  }

  event.respondWith(cacheFirst(request));
});

async function networkFirstShell(request) {
  try {
    const response = await fetch(request);
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (
      (await cache.match(new URL('index.html', self.registration.scope))) ||
      (await cache.match(new URL('./', self.registration.scope))) ||
      new Response('Offline', { status: 503 })
    );
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    // Cache same-origin static files we did not know about at build time.
    if (response.ok && response.type === 'basic' && !new URL(request.url).pathname.includes('/demo/')) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline', { status: 503 });
  }
}

async function serveMedia(request, url) {
  const cache = await caches.open(MEDIA_CACHE);
  const key = url.origin + url.pathname;
  const cached = await cache.match(key);
  if (!cached) return new Response('Not downloaded', { status: 404 });

  const blob = await cached.blob();
  const size = blob.size;
  const type = cached.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  const range = request.headers.get('Range');

  const baseHeaders = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };

  if (!range) {
    return new Response(blob, { status: 200, headers: { ...baseHeaders, 'Content-Length': String(size) } });
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) {
    return new Response(null, { status: 416, headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` } });
  }

  let start;
  let end;
  if (match[1] === '') {
    // Suffix range: last N bytes.
    const suffix = Number(match[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }

  if (Number.isNaN(start) || Number.isNaN(end) || start >= size || start > end) {
    return new Response(null, { status: 416, headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` } });
  }

  return new Response(blob.slice(start, end + 1, type), {
    status: 206,
    headers: {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
    },
  });
}
