# tune

Offline-first music player as a PWA: one codebase for the web, Android and iOS.

**Open / install:** https://m4hdisa.github.io/tune/
(Android Chrome: menu → Install app · iPhone Safari: Share → Add to Home Screen · Desktop Chrome/Edge: install icon in the address bar)

Every push to `main` is built and deployed to GitHub Pages by `.github/workflows/deploy.yml`.

- Turntable (vinyl) and classic players, 20 accent colours, light/dark
- Synced lyrics from [LRCLIB](https://lrclib.net), cached for offline use
- 10-band equalizer with presets and your own presets
- Queue, shuffle, repeat, autoplay, sleep timer, lock-screen / notification controls (Media Session)
- Playlist import from Spotify, YouTube and CSV/text files (Exportify, TuneMyMusic, …), with fuzzy matching (ISRC → title + artist + duration)
- Songs that no source has yet stay in the playlist as "missing" and are linked automatically once a source has them
- **Offline playback**: files added from the device and downloaded songs play with no network

## Run

```bash
npm install
npm run dev        # http://127.0.0.1:5173 (no service worker in dev)
npm run build      # production build in dist/
npm run preview    # serves dist/ at http://127.0.0.1:4173 (service worker on)
```

Host `dist/` on any static HTTPS host (Netlify, Cloudflare Pages, your VPS with nginx, …).
A PWA needs HTTPS (or 127.0.0.1) for the service worker, offline storage and Spotify login.

Install it: Android Chrome → menu → *Install app*; iOS Safari → Share → *Add to Home Screen*.

## Music sources

All audio comes through a **source adapter** (`src/sources/`). The rest of the app only uses this interface:

| Method | Purpose |
|---|---|
| `search(query)` | free-text search |
| `match(meta)` | find a song from imported metadata (title / artist / duration / ISRC) |
| `getStreamUrl(track)` | URL the `<audio>` element plays |
| `getDownloadUrl?(track)` | optional, file to save for offline |

Built in (all free):

- **On this device** (`local.ts`): files the user adds. Copied into on-device storage, always offline.
- **Audius** (`audius.ts`): open music platform, independent artists. No key. Search, trending, offline download.
- **Internet Archive** (`archive.ts`): public-domain music, netlabels, live concerts. No key. Offline download.
- **Internet radio** (`radio.ts`): thousands of stations via radio-browser.info. No key. Live only (HTTPS streams).
- **Jamendo** (`jamendo.ts`): Creative Commons music. Needs a free Client ID (Settings → Music sources → Add source).
- **Remote catalog** (`catalog.ts`): a JSON file listing songs on your own server (format documented in the file). `public/demo/` is a generated example (`npm run demo`), disabled by default.
- **Template** (`template.ts`): skeleton for your own backend. Copy, implement, register in `registry.ts`.

Sources with `browse()` fill the **Discover** shelves on Home.

Remote sources must send CORS headers (`Access-Control-Allow-Origin`) so songs can be downloaded for offline use and routed through the equalizer.

## How offline works

- `src/sw.js` (built by a small plugin in `vite.config.ts`) precaches the whole app shell.
- Audio and artwork are stored in the Cache API under `<app>/__media__/…`. The service worker serves them with
  **HTTP Range / 206 responses**, which iOS Safari requires to play and seek audio coming from a service worker.
- Library, playlists, history and lyrics live in IndexedDB.
- Settings → Storage → *Protect downloads* calls `navigator.storage.persist()` so the browser does not evict music.

## Platform notes

- **iOS**: install to the Home Screen for reliable storage. Background playback works but is less robust than native; the
  equalizer (Web Audio) can pause music in the background, so it is off by default.
- **Android home-screen widgets** are not possible for a PWA. They need a native wrapper (e.g. Capacitor) later.
- **Spotify import**: create an app at developer.spotify.com, add the Redirect URI shown in Settings (Spotify accepts
  `https://…` or `http://127.0.0.1:…`, not `localhost`), and paste the Client ID in Settings.
- **YouTube import**: YouTube Data API v3 key in Settings (metadata only).

## Installable apps (no hosting needed)

Push a version tag and GitHub Actions builds the apps and attaches them to a **GitHub Release**:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

| Platform | Built with | File |
|---|---|---|
| Android | Capacitor (`android/`) | `tune-<version>-android.apk`, signed with the release key |
| Windows | Tauri (`src-tauri/`) | `tune_<version>_x64-setup.exe`, `.msi` |
| macOS | Tauri | `tune_<version>_universal.dmg` (not notarised: right-click → Open the first time) |
| Linux | Tauri | `.AppImage`, `.deb`, `.rpm` |
| iPhone | PWA | open the website in Safari → Share → Add to Home Screen |

The Android app uses a native media session (foreground service) so music keeps playing with the screen off.
Android release signing reads `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
from repository secrets. Keep a private backup of the key: Android only accepts updates signed with the same key.
