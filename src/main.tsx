import { createRoot } from 'react-dom/client';
import { App } from './App';
import { handleSpotifyRedirect } from './import/spotify';
import { loadLibrary } from './lib/library';
import { libraryStore } from './lib/libraryState';
import { isNativeApp } from './lib/platform';
import { loadSettings } from './lib/settings';
import { initTheme } from './lib/theme';
import { checkForUpdates } from './lib/updates';
import { trimImageCache } from './lib/imageCache';
import { errorText, toast } from './lib/toast';
import { player } from './player/player';
import '@fontsource-variable/geist';
import '@fontsource-variable/vazirmatn';
import './styles.css';

function registerServiceWorker() {
  // Installed apps ship their files inside the package: no service worker needed
  // (downloads then play from blob: URLs read out of the same media cache).
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || isNativeApp()) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then((reg) => {
      const offerUpdate = (worker: ServiceWorker) =>
        toast('A new version of tune is ready', { label: 'Update', run: () => worker.postMessage('skipWaiting') }, 15000);
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
        });
      });
      // check for updates when the app comes back to the foreground
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reg.update().catch(() => {}));
    })
    .catch((err) => console.warn('Service worker registration failed', err));
}

async function boot() {
  await loadSettings();
  initTheme();
  await loadLibrary();
  player.restore();

  // keep queued copies of tracks in sync with library changes (likes, downloads)
  let prev = libraryStore.get().tracks;
  libraryStore.subscribe(() => {
    const next = libraryStore.get().tracks;
    if (next === prev) return;
    for (const t of player.state.queue) if (next[t.id] && next[t.id] !== prev[t.id]) player.refreshTrack(next[t.id]);
    prev = next;
  });

  createRoot(document.getElementById('root')!).render(<App />);
  registerServiceWorker();
  // installed apps: look for a newer GitHub release once per launch, after startup settles
  setTimeout(() => void checkForUpdates(), 5000);
  setTimeout(() => void trimImageCache(), 15000);

  handleSpotifyRedirect()
    .then((done) => done && toast('Connected to Spotify'))
    .catch((err) => toast(errorText(err)));
}

void boot();
