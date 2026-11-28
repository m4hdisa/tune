/**
 * Lock-screen / notification / headset controls.
 *
 * - Web & desktop: the browser Media Session API.
 * - Android / iOS app: @capgo/capacitor-media-session, which runs a native media
 *   session (an Android foreground service), so playback keeps going with the
 *   screen off and the controls appear in the notification shade.
 */
import { isCapacitorApp } from '../lib/platform';

export type Action = 'play' | 'pause' | 'previoustrack' | 'nexttrack' | 'seekto' | 'seekbackward' | 'seekforward' | 'stop';
export interface Meta {
  title: string;
  artist: string;
  album: string;
  artwork?: string | null;
}
type Handler = (details: { seekTime?: number | null; seekOffset?: number | null }) => void;

type NativePlugin = typeof import('@capgo/capacitor-media-session')['MediaSession'];
let nativePlugin: Promise<NativePlugin> | null = null;
const native = () => (nativePlugin ??= import('@capgo/capacitor-media-session').then((m) => m.MediaSession));

const webSession = () => (typeof navigator !== 'undefined' ? navigator.mediaSession : undefined);
const quiet = (p: Promise<unknown> | void) => void Promise.resolve(p).catch(() => {});

export function setActionHandler(action: Action, handler: Handler | null) {
  if (isCapacitorApp()) {
    quiet(native().then((ms) => ms.setActionHandler({ action }, handler ? (d) => handler({ seekTime: d.seekTime }) : null)));
    return;
  }
  try {
    webSession()?.setActionHandler(action, handler as MediaSessionActionHandler | null);
  } catch {
    /* action not supported by this browser */
  }
}

export function setMetadata(meta: Meta) {
  const art = meta.artwork;
  if (isCapacitorApp()) {
    // the native side can only fetch http(s) artwork
    const artwork = art && /^https?:/.test(art) ? [{ src: art, sizes: '512x512' }] : [];
    quiet(native().then((ms) => ms.setMetadata({ title: meta.title, artist: meta.artist, album: meta.album, artwork })));
    return;
  }
  const ms = webSession();
  if (!ms || typeof MediaMetadata === 'undefined') return;
  ms.metadata = new MediaMetadata({
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    artwork: art
      ? [{ src: art, sizes: '512x512' }]
      : [{ src: new URL('icons/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }],
  });
}

export function setPlaybackState(state: 'playing' | 'paused' | 'none') {
  if (isCapacitorApp()) {
    quiet(native().then((ms) => ms.setPlaybackState({ playbackState: state })));
    return;
  }
  const ms = webSession();
  if (ms) ms.playbackState = state;
}

export function setPositionState(duration: number, position: number, playbackRate: number) {
  if (isCapacitorApp()) {
    quiet(native().then((ms) => ms.setPositionState({ duration, position, playbackRate })));
    return;
  }
  try {
    webSession()?.setPositionState?.({ duration, position, playbackRate });
  } catch {
    /* invalid state during track switches */
  }
}
