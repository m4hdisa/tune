<div align="center">

<img src="public/icons/icon-192.png" width="96" alt="tune">

# tune

**A music player that learns what you like: YouTube's and SoundCloud's catalogues in one search, mixes made from your own listening, synced lyrics and offline playback. No account, nothing leaves your device.**

[![Windows](https://img.shields.io/github/v/release/m4hdisa/tune?label=Windows&color=2563eb)](https://github.com/m4hdisa/tune/releases/latest)
[![Android](https://img.shields.io/github/v/release/m4hdisa/tune?label=Android&logo=android&color=16a34a)](https://github.com/m4hdisa/tune/releases/latest)
[![Web](https://img.shields.io/badge/Web-open%20in%20browser-e0245e)](https://m4hdisa.github.io/tune/)
[![Downloads](https://img.shields.io/github/downloads/m4hdisa/tune/total?label=downloads&color=64748b)](https://github.com/m4hdisa/tune/releases)

**English** · [فارسی](README.fa.md)

</div>

![tune on the desktop](docs/desktop.jpg)

## Download

| | Platform | Get it | Notes |
|---|---|---|---|
| **Windows** | Windows 10 / 11, x64 | [**Download tune for Windows**](https://github.com/m4hdisa/tune/releases/latest) | One file, `tune-x.y.z-setup.exe`: open it and press Install. No admin rights needed. Updates itself after that. |
| **Android** | Android 7+ | [**Download tune for Android**](https://github.com/m4hdisa/tune/releases/latest) | `tune-x.y.z-android.apk`. Allow installing from this source when asked. |
| **Linux** | x64, 2022 or newer | [**Download tune for Linux**](https://github.com/m4hdisa/tune/releases/latest) | `.deb` for Ubuntu / Debian / Mint, `.rpm` for Fedora, or the `.AppImage` anywhere (`chmod +x`, then open it). |
| **Web** | Any modern browser | [**Open tune**](https://m4hdisa.github.io/tune/) | Install it from the browser menu, or *Share → Add to Home Screen* on iPhone. |

<p align="center"><img src="docs/installer.jpg" width="560" alt="tune Setup"></p>

Install over an older version to update: your library, playlists and settings are kept. The Windows and Linux apps install new versions by themselves; on Android, tune tells you when a new APK is out.

## At a glance

> [!TIP]
> **It follows what you play.** Start listening to a new artist and Home and Remix change with you: new shelves, a **Right Now** mix, and an Up Next queue that keeps going with similar songs.

| Home | Remix | Search |
|---|---|---|
| ![Home](docs/home.jpg) | ![Remix](docs/remix.jpg) | ![Search: YouTube and SoundCloud together](docs/search.jpg) |
| **SoundCloud artist** | **Player** | **Browse** |
| ![SoundCloud artist page](docs/artist.jpg) | ![Player, with where the song plays from](docs/player.jpg) | ![Browse](docs/browse.jpg) |

- **YouTube's music, no ads:** search songs, albums and artists; artist pages with top songs, albums, videos, playlists and uploads, and search inside them.
- **SoundCloud too** (Windows and Android apps): its songs show up in the same search, and SoundCloud artists and albums get their own pages. A small YouTube or SoundCloud logo before each title tells you where a song comes from.
- **Made for you, on your device:** *For You* shelves, mixes and playlists come from your plays, likes and searches. Nothing is sent anywhere.
- **Follow artists** from YouTube or SoundCloud: they sit in the sidebar and on Home, one tap away.
- **Bring your playlists:** paste a YouTube or SoundCloud link, or import from Spotify and CSV / text files.
- **Synced lyrics** that scroll with the song, over moving colours from the cover.
- **Offline:** download songs, or add your own files; they play with no network.
- **Persian first-class:** Persian and Finglish searches find each other, right-to-left titles look right.

---

## Features

<details open>
<summary><b>Listening</b></summary>

- **Up Next that doesn't stop:** play a song from search and Up Next fills with songs of the same vibe (not the rest of the results), and keeps going like a radio.
- **It keeps playing:** when YouTube refuses a song (a region block, a dead link), tune tries a fresh link and then the same song on SoundCloud. The player shows where the song is playing from.
- **Choose the output** (Windows app and desktop browsers): send tune to headphones, speakers or a screen without changing Windows' default device.
- **Queue, shuffle, repeat, sleep timer**, and lock-screen / notification controls.
- **Two players:** a turntable with a spinning record, or a classic full-cover view.
- **10-band equalizer** with presets and your own. It works on your own files and downloaded songs: browsers don't let apps change the sound of a YouTube stream.

</details>

<details open>
<summary><b>Home and Remix</b></summary>

- **Home:** your top songs and artists, how long you listened, *Because you listen to …* shelves, new artists you might like.
- **Remix:** mixes built from your taste: **Right Now**, **Your Mix**, **Discovery** (artists new to you), one per favourite artist, your genre, and your favourites. A mix is new music: at most one song you've already heard, the rest picked to your taste. Each mix stays the same through the day unless what you listen to changes.
- **Two kinds of taste:** what you've played in the last few days counts the most, so a new artist shows up right away; your long-term favourites keep it balanced.

</details>

<details>
<summary><b>Library and import</b></summary>

- Songs, liked songs, downloads, playlists and artists, all stored on your device.
- **Import** from YouTube (playlist links and `watch_videos` links), SoundCloud (playlists, albums, an artist's tracks or likes, `on.soundcloud.com` share links), Spotify and CSV / text exports (Exportify, TuneMyMusic, …), with fuzzy matching on title, artist, duration and ISRC.
- Songs no source has yet stay in the playlist as *missing* and fill in by themselves once a source has them.

</details>

<details>
<summary><b>Look and feel</b></summary>

- **Liquid Glass** tab bar and player: on Windows (the app, Chrome and Edge) the glass bends the light behind it; phones and other browsers get a lighter glass that stays smooth.
- Dark, light or automatic; 20 accent colours; an optional glow from the playing song's cover.
- Sideways rows show ‹ › buttons when you hover them with a mouse.

</details>

<details>
<summary><b>Windows: YouTube without a VPN</b> (experimental)</summary>

- Under *Settings → Connection*, the Windows app can reach YouTube and SoundCloud directly where they are filtered: it looks their addresses up over DNS-over-HTTPS and splits the TLS handshake so the name is not seen. If that gets no answer it goes through Bridge's local proxy when Bridge is running. Everything else goes out as usual.
- Choose **No VPN** (default), **Bridge** or **System** (your own VPN), and see how the latest connections went.

</details>

## Privacy

tune has no server and no account. Your library, history and taste stay in the app's storage on your device. The app talks only to the music sources you turn on (YouTube, SoundCloud, Audius, Internet Archive, Jamendo), to [LRCLIB](https://lrclib.net) for lyrics and to GitHub to look for updates.

---

## Build from source

Requires Node.js 22+.

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # production build in dist/
npm run preview    # serves dist/ at http://127.0.0.1:4173, service worker on
```

Apps: `npm run desktop:build` (Tauri, needs Rust) and `npm run android:sync` (Capacitor, then build `android/` in Android Studio).

**Releases:** pushing a tag such as `v0.2.0` makes GitHub Actions build the Windows setup, the Android APK and the Linux packages and attach them to a release, with the `latest.json` installed desktop apps update from (`.github/workflows/release.yml`). Changes to `src-tauri/` or `installer/` are test-built on every push (`.github/workflows/windows-check.yml`). Every push to `main` deploys the website to GitHub Pages (`.github/workflows/deploy.yml`).

<details>
<summary><b>How it's put together</b></summary>

- **One codebase:** a React + TypeScript PWA. Windows and Linux wrap it with [Tauri](https://tauri.app) (`src-tauri/`), Android with [Capacitor](https://capacitorjs.com) (`android/`).
- **tune Setup** (`installer/`): a small Tauri app with its own install window that carries tune's NSIS installer inside and runs it silently. Run with arguments (as the updater does) it passes them straight to NSIS; without WebView2 it falls back to the classic wizard.
- **Music sources** (`src/sources/`) all share one interface (`search`, `match`, `getStreamUrl`, optional `getDownloadUrl`, `browse`, `related`): YouTube, SoundCloud, Audius, Internet Archive, Jamendo, files on the device, and a remote JSON catalog. `template.ts` is a skeleton for your own.
- **SoundCloud** (`src/sources/soundcloud.ts`) sends no CORS headers, so its requests go out natively: CapacitorHttp on Android, a Rust `http_get` command on Windows (SoundCloud hosts only). That is why it works in the apps and not in a browser; under `npm run dev` a dev-only `/__native` route in `vite.config.ts` stands in.
- **Windows networking** (`src-tauri/src/net.rs`): the local proxy WebView2 goes through for the *No VPN* connection mode.
- **Offline:** `src/sw.js` precaches the app; audio and artwork live in the Cache API and are served with HTTP Range (206) responses, which iOS needs to play and seek. Library, playlists, history and lyrics are in IndexedDB.
- **Taste** (`src/lib/taste.ts`, `tasteStore.ts`): plays, likes and searches become a long-term and a right-now picture; Home (`ui/pages/Browse.tsx`) and Remix (`lib/mixes.ts`) rebuild from it.
- **Android signing** reads `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` from repository secrets; desktop updates are signed with `TAURI_SIGNING_PRIVATE_KEY`. Keep private backups: Android only accepts updates signed with the same key.

</details>

## Credits

- Lyrics from [LRCLIB](https://lrclib.net).
- Music from [YouTube](https://www.youtube.com), [SoundCloud](https://soundcloud.com), [Audius](https://audius.co), the [Internet Archive](https://archive.org) and [Jamendo](https://www.jamendo.com). tune is not affiliated with any of them.
- Icons from [Phosphor](https://phosphoricons.com); fonts Geist, Vazirmatn and Noto Sans.
- The app icon and the Browse category artwork were made with [Higgsfield](https://higgsfield.ai).
