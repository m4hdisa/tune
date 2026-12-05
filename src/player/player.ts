import { addHistory, recentHistory } from '../lib/db';
import { allTracks, getTrack } from '../lib/libraryState';
import { audioKey, playableMediaUrl } from '../lib/media';
import { settingsStore } from '../lib/settings';
import { createStore } from '../lib/store';
import { errorText, toast } from '../lib/toast';
import type { RepeatMode, Track } from '../lib/types';
import { getSource, getSources } from '../sources/registry';
import { Equalizer } from './eq';
import { outputSupported, outputsStore, refreshOutputs } from './output';
import * as media from './mediaSession';
import { lookupArtwork } from '../lib/artwork';

export interface PlayerState {
  queue: Track[];
  index: number;
  /** Similar songs for the current one are being looked up for Up next. */
  suggesting?: boolean;
  playing: boolean;
  loading: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  /** Order before shuffle, to restore it when shuffle is turned off. */
  unshuffled: Track[] | null;
  context: string;
  /** Where the current song is really streaming from: 'YouTube', 'SoundCloud', 'Downloaded', … ('' while unknown). */
  via?: string;
  sleep: { endsAt: number | null; endOfTrack: boolean };
  /** 0..1, the user's volume (iOS ignores it: hardware buttons only) */
  volume: number;
}

/** iOS Safari does not let web pages change volume; detect it so the UI can hide the slider. */
export const volumeSupported = (() => {
  try {
    const a = new Audio();
    a.volume = 0.5;
    return a.volume === 0.5;
  } catch {
    return false;
  }
})();

const savedVolume = (() => {
  const v = Number(localStorage.getItem('evon:volume'));
  return Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem('evon:volume') !== null ? v : 0.7;
})();

export interface TimeState {
  position: number;
  duration: number;
}

export const playerStore = createStore<PlayerState>({
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  shuffle: false,
  repeat: 'off',
  unshuffled: null,
  context: '',
  sleep: { endsAt: null, endOfTrack: false },
  volume: savedVolume,
});

/** Updated several times a second; kept separate so lists do not re-render. */
export const timeStore = createStore<TimeState>({ position: 0, duration: 0 });

const SAVE_KEY = 'evon:player';

function shuffled<T>(items: T[]) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function artworkUrl(track: Pick<Track, 'artworkKey'> | undefined): Promise<string | null> {
  const key = track?.artworkKey;
  if (!key) return null;
  if (/^(https?:|blob:|data:)/.test(key) || key.startsWith('./') || key.startsWith('/')) return key;
  if (key.startsWith('art/')) return playableMediaUrl(key);
  return null;
}

/**
 * Only audio the page is allowed to read can go through Web Audio. YouTube's servers (googlevideo) send no
 * CORS headers, so a routed element playing them either fails to load (CORS mode) or plays silence: blob:
 * (your files, downloads), data: and same-origin URLs are the ones the equalizer can hear.
 */
function eqCanHear(url: string): boolean {
  if (url.startsWith('blob:') || url.startsWith('data:')) return true;
  try {
    return new URL(url, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

function makeAudio(): HTMLAudioElement {
  const a = new Audio();
  a.preload = 'auto';
  a.volume = savedVolume * savedVolume; // perceptual curve, see applyVolume
  a.setAttribute('playsinline', '');
  return a;
}

class Player {
  /** The element playing now: `plain`, or `routed` when the equalizer is on and can hear the song. */
  audio: HTMLAudioElement;
  /** Never touches Web Audio, so any stream plays (YouTube included). */
  private readonly plain: HTMLAudioElement;
  /** Goes through the equalizer once it is built (routing an element can never be undone). */
  private readonly routed: HTMLAudioElement;
  readonly eq: Equalizer;
  private loadToken = 0;
  /** The load whose URL is on the element now: an error event from an older one is not about this song. */
  private srcToken = 0;
  /** The song whose URL was already thrown away once and asked for again (tryAnotherUrl). */
  private retriedId: string | null = null;
  private historyLogged = false;
  private consecutiveErrors = 0;
  private pendingSeek: number | null = null;
  private lastPositionState = 0;
  private sleepTimer: number | null = null;
  /** 0..1 multiplier used by the sleep-timer fade, on top of the user's volume */
  private fade = 1;
  private volumeBeforeMute = 1;

  constructor() {
    this.plain = makeAudio();
    this.routed = makeAudio();
    this.routed.crossOrigin = 'anonymous';
    this.audio = this.plain;
    this.eq = new Equalizer(this.routed);
    this.bindAudio(this.plain);
    this.bindAudio(this.routed);
    this.bindMediaSession();
    this.bindSettings();
    window.addEventListener('pagehide', () => this.save());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && this.save());
    setInterval(() => this.save(), 5000);
  }

  get state() {
    return playerStore.get();
  }

  get current(): Track | undefined {
    const s = this.state;
    const t = s.queue[s.index];
    // prefer the library version (it knows about likes / downloads)
    return t ? getTrack(t.id) ?? t : undefined;
  }

  private patch(p: Partial<PlayerState>) {
    playerStore.set((s) => ({ ...s, ...p }));
  }

  /* ───────────── audio element ───────────── */

  private bindAudio(el: HTMLAudioElement) {
    // events of the element that is not playing (one just switched away from) are ignored
    const a = el;
    const on = (type: string, fn: () => void) => el.addEventListener(type, () => el === this.audio && fn());
    on('play', () => {
      this.patch({ playing: true });
      this.eq.resume();
      this.updatePositionState(true);
    });
    on('pause', () => {
      this.patch({ playing: false });
      this.updatePositionState(true);
    });
    on('waiting', () => this.patch({ loading: true }));
    on('playing', () => this.patch({ loading: false }));
    on('canplay', () => this.patch({ loading: false }));
    on('loadedmetadata', () => {
      if (this.pendingSeek !== null) {
        a.currentTime = Math.min(this.pendingSeek, a.duration || this.pendingSeek);
        this.pendingSeek = null;
      }
      timeStore.set({ position: a.currentTime, duration: this.duration() });
      this.updatePositionState(true);
    });
    on('durationchange', () => timeStore.set({ position: a.currentTime, duration: this.duration() }));
    on('timeupdate', () => {
      timeStore.set({ position: a.currentTime, duration: this.duration() });
      if (!this.historyLogged && a.currentTime > 30) this.logHistory();
      this.updatePositionState();
    });
    on('ended', () => this.onEnded());
    on('error', () => this.onError());
  }

  private duration() {
    const d = this.audio.duration;
    return Number.isFinite(d) && d > 0 ? d : this.current?.duration ?? 0;
  }

  private logHistory() {
    const t = this.current;
    if (!t) return;
    this.historyLogged = true;
    void addHistory(t.id, t);
  }

  private async resolveUrl(track: Track): Promise<{ url: string; via: string }> {
    const stored = getTrack(track.id) ?? track;
    if (stored.offline) {
      const url = await playableMediaUrl(audioKey(stored.id));
      if (url) return { url, via: 'Downloaded' };
    }
    if (!navigator.onLine) throw new Error('You are offline and this song is not downloaded');
    const source = getSource(stored.sourceId);
    if (!source) throw new Error('The source of this song is disabled or removed');
    try {
      return { url: await source.getStreamUrl(stored), via: source.kind === 'local' ? 'This device' : source.name };
    } catch (err) {
      // YouTube refused (its bot check on VPN addresses, a region block): the same song from SoundCloud,
      // when that source is switched on
      const alt = source.kind === 'youtube' ? await this.fromSoundCloud(stored) : null;
      if (alt) return alt;
      throw err;
    }
  }

  private async fromSoundCloud(track: Track): Promise<{ url: string; via: string } | null> {
    for (const s of getSources()) {
      if (s.kind !== 'soundcloud') continue;
      try {
        const m = await s.match({ title: track.title, artist: track.artist, duration: track.duration, isrc: track.isrc });
        if (m) return { url: await s.getStreamUrl(m), via: `${s.name} · YouTube refused it` };
      } catch {
        /* not there either */
      }
    }
    return null;
  }

  /** hls.js, while an HLS stream plays on a browser that cannot play HLS by itself (Chromium, WebView2). */
  private hls: { destroy(): void } | null = null;

  private detachHls() {
    this.hls?.destroy();
    this.hls = null;
  }

  /**
   * Puts `url` on the current element. HLS playlists (SoundCloud streams) go through hls.js where the
   * browser has no HLS of its own; it is only loaded when one comes along. Returns false when a newer
   * load took over meanwhile.
   */
  private async setSource(url: string, token: number): Promise<boolean> {
    this.detachHls();
    const isHls = /\.m3u8(\?|$)/i.test(url) || /\/playlist\.m3u8/i.test(url);
    if (!isHls || this.audio.canPlayType('application/vnd.apple.mpegurl')) {
      this.audio.src = url;
      return true;
    }
    const { default: Hls } = await import('hls.js');
    if (token !== this.loadToken) return false;
    if (!Hls.isSupported()) {
      this.audio.src = url;
      return true;
    }
    const h = new Hls({ enableWorker: true });
    h.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal || this.hls !== h) return;
      this.detachHls();
      this.failAndSkip(`stream error (${data.details})`);
    });
    h.loadSource(url);
    h.attachMedia(this.audio);
    this.hls = h;
    return true;
  }

  /** Plays through `el` from now on; the other element is stopped and emptied. */
  private useElement(el: HTMLAudioElement) {
    if (el === this.audio) return;
    this.detachHls();
    const old = this.audio;
    this.audio = el; // switch first, so the old element's pause / emptied events are ignored
    old.pause();
    old.removeAttribute('src');
    old.load();
    if (el === this.routed) {
      try {
        this.eq.setEnabled(true);
      } catch (err) {
        toast(errorText(err));
        this.audio = this.plain;
        return;
      }
    }
    this.applyVolume();
  }

  private async load(index: number, autoplay: boolean, seekTo?: number) {
    const s = this.state;
    const track = s.queue[index];
    if (!track) return;
    const token = ++this.loadToken;
    if (this.retriedId !== track.id) this.retriedId = null;
    this.historyLogged = false;
    this.patch({ index, loading: true, via: '' });
    timeStore.set({ position: seekTo ?? 0, duration: track.duration ?? 0 });
    void this.updateMetadata(track);

    try {
      const { url, via } = await this.resolveUrl(track);
      if (token !== this.loadToken) return;
      this.patch({ via });
      this.pendingSeek = seekTo ?? null;
      this.useElement(settingsStore.get().eqEnabled && eqCanHear(url) ? this.routed : this.plain);
      if (!(await this.setSource(url, token))) return;
      this.srcToken = token;
      if (autoplay) {
        await this.audio.play().catch((err: DOMException) => {
          if (err.name === 'NotAllowedError') this.patch({ playing: false, loading: false });
          else if (err.name !== 'AbortError') throw err;
        });
      } else {
        if (!this.hls) this.audio.load(); // load() would drop the stream hls.js has attached
        this.patch({ loading: false });
      }
      this.consecutiveErrors = 0;
      if (autoplay) setTimeout(() => token === this.loadToken && this.warmNext(), 4000);
      void this.topUpRadio();
    } catch (err) {
      if (token !== this.loadToken) return;
      if (this.srcToken === token && this.tryAnotherUrl()) return;
      this.failAndSkip(errorText(err));
    }
  }

  /**
   * The source gave a URL the element could not load (YouTube: some clients' urls are refused, 403):
   * tell the source, and load the song once more with a new URL instead of skipping it.
   */
  private tryAnotherUrl(): boolean {
    const t = this.current;
    if (!t || this.retriedId === t.id) return false;
    const stored = getTrack(t.id) ?? t;
    if (stored.offline) return false;
    const source = getSource(stored.sourceId);
    if (!source?.streamFailed) return false;
    source.streamFailed(stored);
    this.retriedId = t.id;
    const at = this.audio.currentTime;
    void this.load(this.state.index, true, at > 1 ? at : undefined);
    return true;
  }

  /**
   * Warms up the next song while this one plays: resolves its URL and follows the
   * host's redirect (Internet Archive sends /download to a storage server), so the
   * DNS / TLS / redirect cost is paid before the user presses next. No audio is fetched.
   */
  private async warmNext() {
    const next = this.state.queue[this.state.index + 1];
    if (!next || next.extra?.live || getTrack(next.id)?.offline || !navigator.onLine) return;
    try {
      const { url } = await this.resolveUrl(next);
      if (/^https?:/.test(url)) await fetch(url, { method: 'HEAD', mode: 'no-cors', cache: 'no-store' });
    } catch {
      /* best effort */
    }
  }

  private onError() {
    if (!this.audio.src || this.audio.src === location.href) return;
    if (this.srcToken !== this.loadToken) return; // a newer load is already under way
    if (this.tryAnotherUrl()) return;
    const code = this.audio.error?.code;
    const reason =
      code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
        ? 'format not supported or source unreachable'
        : code === MediaError.MEDIA_ERR_NETWORK
          ? 'network error'
          : 'playback error';
    this.failAndSkip(reason);
  }

  private failAndSkip(reason: string) {
    const t = this.current;
    this.patch({ loading: false, playing: false });
    this.consecutiveErrors++;
    toast(`Can't play ${t ? `"${t.title}"` : 'song'}: ${reason}`);
    // YouTube's bot check is about the connection, not the song: the next one would fail the same way,
    // and every extra request keeps the address under suspicion longer. Stay on this song.
    if (/isn't a bot/.test(reason)) {
      this.consecutiveErrors = 0;
      return;
    }
    if (this.consecutiveErrors < Math.min(5, this.state.queue.length)) {
      setTimeout(() => this.next(false), 600);
    } else {
      this.consecutiveErrors = 0;
    }
  }

  private onEnded() {
    if (!this.historyLogged) this.logHistory();
    if (this.state.sleep.endOfTrack) {
      this.cancelSleep();
      this.patch({ playing: false });
      return;
    }
    if (this.state.repeat === 'one') {
      this.audio.currentTime = 0;
      void this.audio.play();
      return;
    }
    void this.next(false);
  }

  /* ───────────── public controls ───────────── */

  /** Replace the queue and start playing. */
  playTracks(tracks: Track[], startIndex = 0, context = '') {
    if (!tracks.length) return;
    const start = Math.max(0, Math.min(startIndex, tracks.length - 1));
    if (this.state.shuffle) {
      const first = tracks[start];
      const rest = shuffled(tracks.filter((_, i) => i !== start));
      this.patch({ queue: [first, ...rest], unshuffled: tracks, context });
      void this.load(0, true);
    } else {
      this.patch({ queue: tracks, unshuffled: null, context });
      void this.load(start, true);
    }
  }

  shufflePlay(tracks: Track[], context = '') {
    if (!tracks.length) return;
    this.patch({ shuffle: true });
    this.playTracks(tracks, Math.floor(Math.random() * tracks.length), context);
  }

  toggle() {
    if (this.state.index < 0) {
      const all = allTracks();
      if (all.length) this.playTracks(all.sort((a, b) => b.addedAt - a.addedAt), 0, 'Library');
      return;
    }
    if (!this.audio.src || this.audio.src === location.href) {
      void this.load(this.state.index, true, timeStore.get().position);
      return;
    }
    if (this.audio.paused) {
      void this.audio.play().catch(() => this.patch({ playing: false }));
    } else {
      this.audio.pause();
    }
  }

  play() {
    if (this.audio.paused) this.toggle();
  }

  pause() {
    this.audio.pause();
  }

  async next(user = true) {
    const s = this.state;
    if (s.index < 0) return;
    if (s.index + 1 < s.queue.length) return this.load(s.index + 1, true);
    if (s.repeat === 'all' || (user && s.repeat === 'one')) return this.load(0, true);
    if (settingsStore.get().autoplay && (await this.appendAutoplay())) return this.load(s.index + 1, true);
    // end of queue
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  prev() {
    const s = this.state;
    if (s.index < 0) return;
    if (this.audio.currentTime > 3 || (s.index === 0 && s.repeat !== 'all')) {
      this.seek(0);
      return;
    }
    const i = s.index === 0 ? s.queue.length - 1 : s.index - 1;
    void this.load(i, true);
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    const d = this.duration();
    this.audio.currentTime = Math.max(0, d ? Math.min(seconds, d - 0.25) : seconds);
    timeStore.set({ position: this.audio.currentTime, duration: d });
    this.updatePositionState(true);
  }

  jumpTo(index: number) {
    if (index >= 0 && index < this.state.queue.length) void this.load(index, true);
  }

  toggleShuffle() {
    const s = this.state;
    const current = s.queue[s.index];
    if (!s.shuffle) {
      const rest = shuffled(s.queue.filter((_, i) => i !== s.index));
      this.patch({ shuffle: true, unshuffled: s.queue, queue: current ? [current, ...rest] : rest, index: current ? 0 : -1 });
    } else {
      const original = s.unshuffled ?? s.queue;
      // keep tracks added while shuffled
      const extra = s.queue.filter((t) => !original.some((o) => o.id === t.id));
      const queue = [...original, ...extra];
      const index = current ? Math.max(0, queue.findIndex((t) => t.id === current.id)) : -1;
      this.patch({ shuffle: false, unshuffled: null, queue, index });
    }
  }

  cycleRepeat() {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    this.patch({ repeat: order[(order.indexOf(this.state.repeat) + 1) % 3] });
  }

  playNext(tracks: Track[]) {
    const s = this.state;
    if (s.index < 0) return this.playTracks(tracks, 0, 'Queue');
    const queue = [...s.queue];
    queue.splice(s.index + 1, 0, ...tracks);
    this.patch({ queue });
    toast(tracks.length === 1 ? `"${tracks[0].title}" plays next` : `${tracks.length} songs play next`);
  }

  addToQueue(tracks: Track[]) {
    const s = this.state;
    if (s.index < 0) return this.playTracks(tracks, 0, 'Queue');
    this.patch({ queue: [...s.queue, ...tracks] });
    toast(tracks.length === 1 ? `Added "${tracks[0].title}" to queue` : `Added ${tracks.length} songs to queue`);
  }

  removeAt(i: number) {
    const s = this.state;
    if (i === s.index) return;
    const queue = s.queue.filter((_, k) => k !== i);
    this.patch({ queue, index: i < s.index ? s.index - 1 : s.index });
  }

  move(from: number, to: number) {
    const s = this.state;
    if (to < 0 || to >= s.queue.length) return;
    const queue = [...s.queue];
    const [t] = queue.splice(from, 1);
    queue.splice(to, 0, t);
    let index = s.index;
    if (from === s.index) index = to;
    else if (from < s.index && to >= s.index) index--;
    else if (from > s.index && to <= s.index) index++;
    this.patch({ queue, index });
  }

  clearUpcoming() {
    const s = this.state;
    this.patch({ queue: s.queue.slice(0, s.index + 1) });
  }

  /** Called when the library changes a track (like / download) so the queue copy stays fresh. */
  refreshTrack(track: Track) {
    const s = this.state;
    if (!s.queue.some((t) => t.id === track.id)) return;
    this.patch({ queue: s.queue.map((t) => (t.id === track.id ? track : t)) });
  }

  /* ───────────── autoplay ("music that keeps going") ───────────── */

  /** The song Up next was last filled for, so one song never asks twice. */
  private radioFor: string | null = null;

  /** Songs like this one: from its own source when it can tell, else from the first source that can (YouTube Music's radio). */
  private async similarTo(track: Track): Promise<Track[]> {
    const own = getSource(track.sourceId);
    const source = own?.related ? own : getSources().find((x) => x.related);
    if (!source?.related) return [];
    return source.related(track).catch(() => [] as Track[]);
  }

  /**
   * Up next keeps going like a radio: when a song starts with fewer than three songs after it, similar
   * songs and artists (YouTube Music's radio for it) are added after them, marked as autoplay. Not while a
   * repeat mode is on or Autoplay is turned off in Settings.
   */
  private async topUpRadio() {
    const s = this.state;
    const cur = s.queue[s.index];
    if (!cur || !settingsStore.get().autoplay || s.repeat !== 'off' || !navigator.onLine) return;
    if (s.queue.length - s.index - 1 >= 3 || this.radioFor === cur.id) return;
    this.radioFor = cur.id;
    this.patch({ suggesting: true });
    try {
      const found = await this.similarTo(cur);
      const now = this.state;
      if (now.queue[now.index]?.id !== cur.id) return; // moved on meanwhile: that song tops up itself
      const recent = new Set((await recentHistory(30)).map((h) => h.trackId));
      const have = new Set(now.queue.map((t) => t.id));
      const fresh = found.filter((t) => !have.has(t.id) && !t.extra?.blocked);
      // songs heard lately go last rather than out, so a short radio still fills up
      const picks = [...fresh.filter((t) => !recent.has(t.id)), ...fresh.filter((t) => recent.has(t.id))]
        .slice(0, 20)
        .map((t) => ({ ...t, extra: { ...t.extra, autoplay: true, autoplayFrom: cur.artist } }));
      if (picks.length) this.patch({ queue: [...now.queue, ...picks] });
    } finally {
      this.patch({ suggesting: false });
    }
  }

  private async appendAutoplay(): Promise<boolean> {
    const s = this.state;
    // the radio first; your library when there is no connection or nothing similar was found
    const before = s.queue.length;
    this.radioFor = null;
    await this.topUpRadio();
    if (this.state.queue.length > before) return true;
    const offline = !navigator.onLine;
    const recent = new Set((await recentHistory(40)).map((h) => h.trackId));
    const inQueue = new Set(s.queue.slice(-50).map((t) => t.id));
    const pool = allTracks().filter((t) => !inQueue.has(t.id) && (!offline || t.offline));
    if (!pool.length) return false;
    const fresh = pool.filter((t) => !recent.has(t.id));
    const base = fresh.length >= 5 ? fresh : pool;
    const last = s.queue[s.queue.length - 1];
    const sameArtist = shuffled(base.filter((t) => last && t.artist === last.artist)).slice(0, 3);
    const others = shuffled(base.filter((t) => !sameArtist.includes(t))).slice(0, 10 - sameArtist.length);
    const picks = shuffled([...sameArtist, ...others]);
    if (!picks.length) return false;
    this.patch({ queue: [...s.queue, ...picks] });
    return true;
  }

  /* ───────────── volume ───────────── */

  /**
   * Slider position → gain on a perceptual curve. Hearing is logarithmic, so a linear
   * mapping made 20-100% sound almost equally loud ("boosted"); squared, 50% on the
   * slider is about -12 dB, which sounds roughly half as loud.
   */
  private applyVolume() {
    const v = Math.max(0, Math.min(1, this.state.volume * this.fade));
    this.audio.volume = v * v;
  }

  setVolume(v: number) {
    const volume = Math.max(0, Math.min(1, v));
    this.patch({ volume });
    this.applyVolume();
    localStorage.setItem('evon:volume', String(volume));
  }

  toggleMute() {
    if (this.state.volume > 0) {
      this.volumeBeforeMute = this.state.volume;
      this.setVolume(0);
    } else {
      this.setVolume(this.volumeBeforeMute || 1);
    }
  }

  /* ───────────── sleep timer ───────────── */

  setSleep(minutes: number | 'track') {
    this.cancelSleep();
    if (minutes === 'track') {
      this.patch({ sleep: { endsAt: null, endOfTrack: true } });
      return;
    }
    const endsAt = Date.now() + minutes * 60_000;
    this.patch({ sleep: { endsAt, endOfTrack: false } });
    this.sleepTimer = window.setInterval(() => {
      const left = endsAt - Date.now();
      if (left <= 0) {
        this.audio.pause();
        this.cancelSleep();
      } else if (left < 8000) {
        this.fade = Math.max(0, left / 8000); // gentle fade out
        this.applyVolume();
      }
    }, 250);
  }

  cancelSleep() {
    if (this.sleepTimer) clearInterval(this.sleepTimer);
    this.sleepTimer = null;
    this.fade = 1;
    this.applyVolume();
    this.patch({ sleep: { endsAt: null, endOfTrack: false } });
  }

  /* ───────────── media session (lock screen / notification) ───────────── */

  private bindMediaSession() {
    media.setActionHandler('play', () => this.play());
    media.setActionHandler('pause', () => this.pause());
    media.setActionHandler('previoustrack', () => this.prev());
    media.setActionHandler('nexttrack', () => void this.next());
    media.setActionHandler('seekto', (d) => d.seekTime != null && this.seek(d.seekTime));
    media.setActionHandler('seekbackward', (d) => this.seek(this.audio.currentTime - (d.seekOffset ?? 10)));
    media.setActionHandler('seekforward', (d) => this.seek(this.audio.currentTime + (d.seekOffset ?? 10)));
    media.setActionHandler('stop', () => this.pause());
  }

  private async updateMetadata(track: Track) {
    const art = (await artworkUrl(track)) ?? (track.extra?.live ? null : await lookupArtwork(track));
    media.setMetadata({ title: track.title, artist: track.artist, album: track.album ?? '', artwork: art });
    document.title = `${track.title} · ${track.artist}`;
  }

  private updatePositionState(force = false) {
    const now = Date.now();
    if (!force && now - this.lastPositionState < 4000) return;
    this.lastPositionState = now;
    media.setPlaybackState(this.audio.paused ? 'paused' : 'playing');
    const duration = this.duration();
    if (!duration) return;
    media.setPositionState(duration, Math.min(this.audio.currentTime, duration), this.audio.playbackRate || 1);
  }

  /* ───────────── settings + persistence ───────────── */

  private bindSettings() {
    let lastEnabled: boolean | null = null;
    let lastGains = '';
    const apply = () => {
      const s = settingsStore.get();
      const gains = JSON.stringify(s.eqGains);
      if (gains !== lastGains) {
        lastGains = gains;
        this.eq.setGains(s.eqGains);
      }
      if (s.eqEnabled !== lastEnabled) {
        lastEnabled = s.eqEnabled;
        // The audio graph is only built when a song the EQ can hear plays (see useElement).
        // Turning it off just flattens the bands; the song keeps playing on its element.
        if (this.eq.isBuilt) this.eq.setEnabled(s.eqEnabled);
        // turned on during a song it can hear (your files, downloads): move that song onto the EQ
        const src = this.audio.currentSrc || this.audio.src;
        if (s.eqEnabled && this.audio === this.plain && this.state.index >= 0 && src && eqCanHear(src)) {
          void this.load(this.state.index, !this.audio.paused, this.audio.currentTime);
        }
      }
    };
    settingsStore.subscribe(apply);
    apply();
    this.bindOutput();
  }

  /** The output picked in the app (output.ts), on both elements and the equalizer. */
  private bindOutput() {
    if (!outputSupported) return;
    let last: string | null = null;
    const apply = (force = false) => {
      const s = settingsStore.get();
      let id = s.audioOutput ?? '';
      // the browser may hand the same device a new id (site data cleared): find it by its name
      const known = outputsStore.get().outputs;
      if (id && known.length && !known.some((o) => o.id === id)) {
        const byName = s.audioOutputLabel ? known.find((o) => o.label === s.audioOutputLabel) : undefined;
        if (byName) id = byName.id;
      }
      if (id === last && !force) return;
      last = id;
      for (const el of [this.plain, this.routed]) {
        const sinkable = el as HTMLAudioElement & { setSinkId(id: string): Promise<void> };
        // unplugged or gone: the system's default until it comes back (devicechange applies it again)
        void sinkable.setSinkId(id).catch(() => sinkable.setSinkId('').catch(() => undefined));
      }
      this.eq.setSink(id);
    };
    settingsStore.subscribe(() => apply());
    outputsStore.subscribe(() => apply(true));
    void refreshOutputs().then(() => apply(true));
  }

  private save() {
    const s = this.state;
    if (s.index < 0) return;
    try {
      localStorage.setItem(
        SAVE_KEY,
        JSON.stringify({
          queue: s.queue.slice(0, 500),
          index: s.index,
          position: this.audio.currentTime || timeStore.get().position,
          shuffle: s.shuffle,
          repeat: s.repeat,
          context: s.context,
        }),
      );
    } catch {
      /* storage full: not critical */
    }
  }

  /** Restores the last queue (paused), so the app "picks up where you left off". */
  restore() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved.queue) || !saved.queue.length) return;
      const queue: Track[] = saved.queue.map((t: Track) => getTrack(t.id) ?? t);
      const index = Math.min(Math.max(0, saved.index | 0), queue.length - 1);
      this.patch({ queue, index, shuffle: !!saved.shuffle, repeat: saved.repeat ?? 'off', context: saved.context ?? '' });
      timeStore.set({ position: saved.position || 0, duration: queue[index].duration ?? 0 });
      void this.updateMetadata(queue[index]);
    } catch {
      /* corrupted state: start fresh */
    }
  }
}

export const player = new Player();
