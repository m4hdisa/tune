import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/**
 * Builds the service worker from src/sw.js and injects the list of every
 * emitted file, so the whole app shell (including lazy chunks) works offline.
 * The version hash changes whenever any output file changes, which makes the
 * browser pick up the new service worker.
 */
function serviceWorker(): Plugin {
  const swSource = fileURLToPath(new URL('./src/sw.js', import.meta.url));
  return {
    name: 'evon-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const staticFiles = [
        './',
        'index.html',
        'manifest.webmanifest',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/maskable-512.png',
        'icons/apple-touch-icon.png',
        // the Browse category pictures, so Search looks right offline too
        ...readdirSync(fileURLToPath(new URL('./public/categories', import.meta.url))).map((f) => `categories/${f}`),
      ];
      const precache = [...new Set([...staticFiles, ...files])];
      const version = createHash('sha256').update(precache.join('|')).digest('hex').slice(0, 12);
      const code = readFileSync(swSource, 'utf8')
        .replace('__PRECACHE__', JSON.stringify(precache))
        .replace('__VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: code });
    },
  };
}

/**
 * Dev server only (never in a build): /__native?url=… does what the apps' native GET does (Rust
 * `http_get`, CapacitorHttp), for the same SoundCloud hosts, so SoundCloud can be tried in a browser
 * tab while developing. See src/sources/nativeGet.ts.
 */
function devNativeGet(): Plugin {
  const allowed = ['soundcloud.com', 'sndcdn.com', 'soundcloud.cloud'];
  return {
    name: 'tune-dev-native-get',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__native', async (req, res) => {
        const target = new URL(req.url ?? '', 'http://x').searchParams.get('url') ?? '';
        let host = '';
        try {
          const u = new URL(target);
          host = u.protocol === 'https:' ? u.hostname : '';
        } catch {
          /* not a url */
        }
        res.setHeader('content-type', 'application/json');
        if (!allowed.some((s) => host === s || host.endsWith(`.${s}`))) {
          res.statusCode = 400;
          res.end(JSON.stringify({ status: 400, body: `${host || target} is not allowed` }));
          return;
        }
        try {
          const r = await fetch(target, { headers: { 'accept-language': 'en', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' } });
          res.end(JSON.stringify({ status: r.status, body: await r.text() }));
        } catch (e) {
          res.statusCode = 502;
          res.end(JSON.stringify({ status: 502, body: String(e) }));
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorker(), devNativeGet()],
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
  build: { target: 'es2020', sourcemap: false },
});
