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
        'brand/tune-logo.svg',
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

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorker()],
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
  build: { target: 'es2020', sourcemap: false },
});
