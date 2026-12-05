import { Fragment, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type React from 'react';
import { downloadsStore, downloadTracks, removeDownload, toggleLike } from '../lib/library';
import { getSource } from '../sources/registry';
import { activeLine, getLyrics, saveManualLyrics } from '../lib/lyrics';
import { hasPersian } from '../lib/persian';
import { settingsStore, updateSettings } from '../lib/settings';
import { createStore, useStore } from '../lib/store';
import type { Lyrics, Track } from '../lib/types';
import { player, playerStore, timeStore, volumeSupported } from '../player/player';
import { closeSheet, Cover, MenuItem, openSheet, SkeletonRows, TrackMenu } from './components';
import { LiquidSurface } from './LiquidSurface';
import { LYRICS_BACKGROUNDS, LyricsBackdrop } from './LyricsBackdrop';
import { toggleFollow, useIsFollowing } from '../lib/follows';
import { primaryArtist } from '../lib/taste';
import { toast } from '../lib/toast';
import { formatTime, useDisplayArtwork, useMediaQuery } from './hooks';
import {
  IconPalette,
  IconFollow,
  IconFollowing,
  IconArrowDown,
  IconArrowUp,
  IconCheckCircle,
  IconChevronDown,
  IconClose,
  IconDownload,
  IconVolumeHigh,
  IconVolumeLow,
  IconVolumeMute,
  IconEq,
  IconHeart,
  IconHeartFill,
  IconLyricsBubble,
  IconPlaylist,
  IconMoon,
  IconMore,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconShuffle,
  IconRadio,
} from './icons';
import { OutputButton } from './OutputPicker';
import { navigate } from './router';
import { libraryStore } from '../lib/libraryState';

type View = 'player' | 'lyrics' | 'queue';
export const nowPlayingStore = createStore<{ open: boolean; view: View }>({ open: false, view: 'player' });

export function openNowPlaying(view: View = 'player') {
  if (!nowPlayingStore.get().open) history.pushState({ nowPlaying: true }, '');
  nowPlayingStore.set({ open: true, view });
}

export function closeNowPlaying() {
  if (history.state?.nowPlaying) history.back();
  else nowPlayingStore.set((s) => ({ ...s, open: false }));
}

window.addEventListener('popstate', () => {
  if (nowPlayingStore.get().open) nowPlayingStore.set((s) => ({ ...s, open: false }));
});

function useCurrent(): Track | undefined {
  const t = useStore(playerStore, (s) => s.queue[s.index]);
  const stored = useStore(libraryStore, (s) => (t ? s.tracks[t.id] : undefined));
  return stored ?? t;
}

/* ───────────────────────── seek bar ───────────────────────── */

/** One line of text that slowly slides back and forth when it is too long to fit (Apple's Now Playing title). */
function Marquee({ text, className }: { text: string; className: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [dist, setDist] = useState(0);
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const measure = () => {
      const over = Math.max(0, i.scrollWidth - o.clientWidth);
      setDist(over > 2 ? (getComputedStyle(o).direction === 'rtl' ? over : -over) : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(o);
    return () => ro.disconnect();
  }, [text]);
  const style = dist ? { ['--dist' as string]: `${dist}px`, ['--dur' as string]: `${Math.max(8, Math.abs(dist) / 25 + 6)}s` } : undefined;
  return (
    <div ref={outer} className={`${className} marquee ${dist ? 'scrolling' : ''}`} dir="auto" title={text}>
      <span ref={inner} style={style}>
        {text}
      </span>
    </div>
  );
}

function SeekBar({ live }: { live?: boolean }) {
  const { position, duration } = useStore(timeStore);
  const [drag, setDrag] = useState<number | null>(null);
  if (live) {
    return (
      <div className="seek live">
        <div className="seek-live-line" />
        <div className="seek-times">
          <span>{formatTime(position)}</span>
          <span className="live-pill">LIVE</span>
        </div>
      </div>
    );
  }
  const value = drag ?? position;
  const pct = duration ? (value / duration) * 100 : 0;
  return (
    <div className="seek">
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.1}
        value={value}
        aria-label="Seek"
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => {
          if (drag !== null) player.seek(drag);
          setDrag(null);
        }}
        onKeyUp={() => {
          if (drag !== null) player.seek(drag);
          setDrag(null);
        }}
      />
      <div className="seek-times">
        <span>{formatTime(value)}</span>
        <span>-{formatTime(Math.max(0, duration - value))}</span>
      </div>
    </div>
  );
}

/* ───────────────────────── volume ───────────────────────── */

export function VolumeBar({ compact }: { compact?: boolean }) {
  const volume = useStore(playerStore, (s) => s.volume);
  if (!volumeSupported) return null; // iPhone/iPad: hardware buttons only
  const Icon = volume === 0 ? IconVolumeMute : volume < 0.5 ? IconVolumeLow : IconVolumeHigh;
  return (
    <div className={`volume ${compact ? 'compact' : ''}`}>
      <button className="icon-btn subtle" aria-label={volume === 0 ? 'Unmute' : 'Mute'} onClick={() => player.toggleMute()}>
        <Icon size={18} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        aria-label="Volume"
        style={{ ['--pct' as string]: `${volume * 100}%` }}
        onChange={(e) => player.setVolume(Number(e.target.value))}
      />
      {!compact && (
        <button className="icon-btn subtle" aria-label="Full volume" onClick={() => player.setVolume(1)}>
          <IconVolumeHigh size={18} />
        </button>
      )}
      <OutputButton />
    </div>
  );
}

/* ───────────────────────── offline download button ───────────────────────── */

function DownloadButton({ track }: { track: Track }) {
  const progress = useStore(downloadsStore, (s) => s[track.id]);
  const source = getSource(track.sourceId);
  if (track.sourceId === 'local' || track.extra?.live || !source?.capabilities.download) return null;
  if (progress !== undefined) {
    return (
      <button className="icon-btn" aria-label="Downloading">
        <span className="dl-ring big" style={{ ['--p' as string]: `${Math.round(progress * 100)}%` }} />
      </button>
    );
  }
  if (track.offline) {
    return (
      <button
        className="icon-btn active"
        aria-label="Downloaded. Tap to remove"
        title="Available offline"
        onClick={() => confirm('Remove this download? It will stream again.') && void removeDownload(track)}
      >
        <IconCheckCircle size={24} />
      </button>
    );
  }
  return (
    <button className="icon-btn" aria-label="Download for offline" title="Download for offline" onClick={() => downloadTracks([track])}>
      <IconDownload size={22} />
    </button>
  );
}

/* ───────────────────────── artwork styles ───────────────────────── */

function Vinyl({ track, playing }: { track: Track; playing: boolean }) {
  return (
    <div className="vinyl-stage">
      <div className={`vinyl ${playing ? 'spinning' : ''}`}>
        <div className="vinyl-grooves" />
        <div className="vinyl-label">
          <Cover track={track} size="100%" radius={999} />
        </div>
        <div className="vinyl-hole" />
      </div>
      <div className={`tonearm ${playing ? 'on' : ''}`} aria-hidden>
        <div className="tonearm-base" />
        <div className="tonearm-arm" />
      </div>
    </div>
  );
}

function ClassicArt({ track, playing }: { track: Track; playing: boolean }) {
  return (
    <div className={`classic-art ${playing ? 'playing' : ''}`}>
      <Cover track={track} size="100%" radius={14} />
    </div>
  );
}

/* ───────────────────────── lyrics ───────────────────────── */

function LyricsEditor({ track, initial, onSaved }: { track: Track; initial: string; onSaved: () => void }) {
  const [text, setText] = useState(initial);
  return (
    <div className="stack lyrics-editor">
      <p className="dim small">
        Paste plain lyrics, or LRC with timestamps like <code>[01:23.45] line</code> for synced lyrics. Saved on this device only.
      </p>
      <textarea className="textarea" rows={12} value={text} onChange={(e) => setText(e.target.value)} dir="auto" placeholder={'[00:12.00] First line\n[00:15.50] Second line'} />
      <div className="toolbar">
        <button
          className="btn primary"
          onClick={async () => {
            await saveManualLyrics(track, text);
            closeSheet();
            onSaved();
          }}
        >
          Save
        </button>
        {initial && (
          <button
            className="btn danger"
            onClick={async () => {
              await saveManualLyrics(track, '');
              closeSheet();
              onSaved();
            }}
          >
            Remove mine
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * A lyric line split into words (Apple Music fills the sung line word by word). Every line is split,
 * so a line that has just been sung can fade from bright to dim instead of snapping. The fill itself
 * (--w on each word) is driven frame by frame by LyricsView, not by React.
 */
function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\s+)/).map((w, i) =>
        w.trim() ? (
          <span key={i} className="lw">
            {w}
          </span>
        ) : (
          w
        ),
      )}
    </>
  );
}

/**
 * LRC only times lines, so the words share the line's time by their length. A line is sung in about
 * 85 ms a letter (never under 1.2 s): when the next line is far away the words still finish on time
 * instead of crawling through the pause.
 */
function useWordFill(box: RefObject<HTMLDivElement | null>, lines: Lyrics['synced'], active: number) {
  useEffect(() => {
    if (!lines || active < 0) return;
    const line = lines[active];
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${active}"]`);
    const words = el ? [...el.querySelectorAll<HTMLElement>('.lw')] : [];
    if (!words.length) return;
    const lens = words.map((w) => (w.textContent ?? '').length);
    const total = lens.reduce((a, b) => a + b, 0) || 1;
    const gap = (lines[active + 1]?.time ?? line.time + 6) - line.time;
    const span = Math.max(0.4, Math.min(gap, Math.max(1.2, total * 0.085)));

    // the audio reports its time only every ~250 ms: between reports, count on from the last one
    let base = { pos: timeStore.get().position, at: performance.now() };
    const unsub = timeStore.subscribe(() => {
      base = { pos: timeStore.get().position, at: performance.now() };
    });
    let raf = 0;
    const frame = () => {
      const playing = playerStore.get().playing;
      const pos = base.pos + (playing ? Math.min(0.6, (performance.now() - base.at) / 1000) : 0);
      const progress = Math.min(1, Math.max(0, (pos - line.time) / span));
      let done = 0;
      words.forEach((w, i) => {
        const start = done / total;
        done += lens[i];
        const end = done / total;
        const p = Math.min(1, Math.max(0, (progress - start) / (end - start || 1)));
        w.style.setProperty('--w', p.toFixed(3));
      });
      if (progress < 1 || playing) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      unsub();
      // a line that is left behind counts as sung
      words.forEach((w) => w.style.setProperty('--w', '1'));
    };
  }, [box, lines, active]);
}

export function LyricsView({ track }: { track: Track }) {
  const [lyrics, setLyrics] = useState<(Lyrics & { manual?: boolean; source?: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const position = useStore(timeStore, (s) => s.position);
  const box = useRef<HTMLDivElement>(null);
  const userScrollAt = useRef(0);
  const browseTimer = useRef<number | undefined>(undefined);
  const [browsing, setBrowsing] = useState(false);
  const live = !!track.extra?.live;
  useEffect(() => () => window.clearTimeout(browseTimer.current), []);

  useEffect(() => {
    if (live) return;
    let alive = true;
    setLyrics(null);
    setError(null);
    getLyrics(track, reload > 0)
      .then((l) => alive && setLyrics(l))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [track.id, track.title, track.artist, reload, live]);

  const lines = lyrics?.synced ?? null;
  const active = lines ? activeLine(lines, position) : -1;
  useWordFill(box, lines, active);

  useEffect(() => {
    if (active < 0 || Date.now() - userScrollAt.current < 3500) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${active}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);

  const openEditor = () => {
    const initial = lyrics?.manual
      ? lyrics.synced
        ? lyrics.synced.map((l) => `[${String(Math.floor(l.time / 60)).padStart(2, '0')}:${(l.time % 60).toFixed(2).padStart(5, '0')}] ${l.text}`).join('\n')
        : lyrics.plain ?? ''
      : '';
    openSheet(<LyricsEditor track={track} initial={initial} onSaved={() => setReload((n) => n + 1)} />, lyrics?.manual ? 'Edit lyrics' : 'Add lyrics');
  };

  const actions = (
    <div className="lyrics-actions">
      <button className="chip" onClick={() => setReload((n) => n + 1)}>
        Search again
      </button>
      <button className="chip" onClick={openEditor}>
        {lyrics?.manual ? 'Edit my lyrics' : 'Add lyrics'}
      </button>
    </div>
  );

  if (live) return <div className="lyrics-msg">Lyrics aren't available for live radio.</div>;
  if (error) return <div className="lyrics-msg">Couldn't load lyrics. {navigator.onLine ? error : 'You are offline.'}</div>;
  if (!lyrics)
    return (
      <div className="lyrics-skeleton" aria-label="Looking for lyrics">
        {[78, 56, 88, 64, 40, 82, 70].map((w, i) => (
          <span key={i} className="skeleton-line" style={{ width: `${w}%`, ['--i' as string]: i }} />
        ))}
      </div>
    );
  if (lyrics.instrumental) return <div className="lyrics-msg">♪ Instrumental ♪</div>;
  if (!lyrics.found) {
    return (
      <div className="lyrics-msg column">
        <div>No lyrics found for this song.</div>
        <div className="dim small">
          Free lyrics databases (LRCLIB, lyrics.ovh) mostly cover well-known songs. Many independent tracks have no published lyrics.
        </div>
        {actions}
      </div>
    );
  }

  if (!lines) {
    return (
      <div className="lyrics plain" dir="auto">
        {lyrics.plain}
        <div className="lyrics-credit">Lyrics · {lyrics.source ?? 'LRCLIB'}</div>
        {actions}
      </div>
    );
  }

  // progress through the active line (0..1) drives the karaoke fill
  const cur = active >= 0 ? lines[active] : null;
  const nextTime = active >= 0 ? (lines[active + 1]?.time ?? (cur ? cur.time + 6 : 0)) : 0;
  const progress = cur ? Math.min(1, Math.max(0, (position - cur.time) / Math.max(0.5, nextTime - cur.time))) : 0;
  const markBrowsing = () => {
    userScrollAt.current = Date.now();
    setBrowsing(true);
    window.clearTimeout(browseTimer.current);
    browseTimer.current = window.setTimeout(() => setBrowsing(false), 3500);
  };

  return (
    <div className={`lyrics ${browsing ? 'browsing' : ''}`} ref={box} onWheel={markBrowsing} onTouchMove={markBrowsing}>
      <div className="lyrics-pad" />
      {lines.map((l, i) => {
        const isActive = i === active;
        const style = {
          ['--d' as string]: Math.min(Math.abs(i - active), 6),
          ...(isActive ? { ['--p' as string]: `${(progress * 100).toFixed(1)}%`, ['--pn' as string]: progress.toFixed(3) } : {}),
        };
        return (
          <button
            key={i}
            data-line={i}
            dir="auto"
            style={style}
            className={`lyric-line ${isActive ? 'active' : i < active ? 'past' : ''} ${hasPersian(l.text) ? 'rtl' : ''}`}
            onClick={() => {
              userScrollAt.current = 0;
              player.seek(l.time);
              player.play();
            }}
          >
            {l.text ? (
              <Words text={l.text} />
            ) : (
              <span className="interlude" aria-label="Instrumental">
                <i />
                <i />
                <i />
              </span>
            )}
          </button>
        );
      })}
      <div className="lyrics-pad" />
      <div className="lyrics-credit">Synced lyrics · {lyrics.source ?? 'LRCLIB'}</div>
      {actions}
    </div>
  );
}

/* ───────────────────────── queue ───────────────────────── */

export function QueueView({ modes }: { modes?: boolean }) {
  const { queue, index, context, shuffle, repeat, suggesting } = useStore(playerStore);
  const upcoming = queue.slice(index + 1);
  return (
    <div className="queue">
      {modes && (
        <div className="queue-modes">
          <button className={`mode-pill ${shuffle ? 'on' : ''}`} aria-pressed={shuffle} onClick={() => player.toggleShuffle()}>
            <IconShuffle size={18} /> Shuffle
          </button>
          <button className={`mode-pill ${repeat !== 'off' ? 'on' : ''}`} aria-pressed={repeat !== 'off'} onClick={() => player.cycleRepeat()}>
            <IconRepeat size={18} /> {repeat === 'one' ? 'Repeat one' : 'Repeat'}
          </button>
        </div>
      )}
      {queue[index] && (
        <>
          <div className="queue-label">Now playing{context ? ` · ${context}` : ''}</div>
          <QueueRow track={queue[index]} i={index} current />
        </>
      )}
      <div className="queue-label row-between">
        <span>Up next · {upcoming.length}</span>
        {upcoming.length > 0 && (
          <button className="link-btn" onClick={() => player.clearUpcoming()}>
            Clear
          </button>
        )}
      </div>
      {upcoming.map((t, k) => {
        // the first suggested song opens the "Autoplay" part of the list
        const startsAutoplay = !!t.extra?.autoplay && (k === 0 || !upcoming[k - 1].extra?.autoplay);
        return (
          <Fragment key={`${t.id}-${index + 1 + k}`}>
            {startsAutoplay && (
              <div className="queue-label autoplay-label">
                <IconRadio size={14} /> Autoplay · similar to {String(t.extra?.autoplayFrom ?? queue[index]?.artist ?? 'this song')}
              </div>
            )}
            <QueueRow track={t} i={index + 1 + k} />
          </Fragment>
        );
      })}
      {suggesting && <SkeletonRows count={3} />}
      {!upcoming.length && !suggesting && (
        <div className="dim small" style={{ padding: '8px 4px' }}>
          {settingsStore.get().autoplay
            ? repeat !== 'off'
              ? 'Repeat is on, so nothing is added after this song.'
              : 'Similar songs and artists play next.'
            : 'Nothing queued. Turn on Autoplay in Settings to keep the music going.'}
        </div>
      )}
    </div>
  );
}

function QueueRow({ track, i, current }: { track: Track; i: number; current?: boolean }) {
  return (
    <div className={`queue-row ${current ? 'current' : ''}`}>
      <button className="track-main" onClick={() => player.jumpTo(i)}>
        <Cover track={track} size={40} radius={5} />
        <div className="track-text">
          <div className="track-title" dir="auto">{track.title}</div>
          <div className="track-sub" dir="auto">{track.artist}</div>
        </div>
      </button>
      {!current && (
        <div className="queue-actions">
          <button className="icon-btn subtle" aria-label="Move up" onClick={() => player.move(i, i - 1)}>
            <IconArrowUp size={16} />
          </button>
          <button className="icon-btn subtle" aria-label="Move down" onClick={() => player.move(i, i + 1)}>
            <IconArrowDown size={16} />
          </button>
          <button className="icon-btn subtle" aria-label="Remove" onClick={() => player.removeAt(i)}>
            <IconClose size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── sleep timer ───────────────────────── */

function SleepMenu() {
  const sleep = playerStore.get().sleep;
  return (
    <div className="menu">
      {[5, 15, 30, 45, 60, 90].map((m) => (
        <MenuItem key={m} icon={<IconMoon size={18} />} label={`${m} minutes`} onClick={() => player.setSleep(m)} />
      ))}
      <MenuItem icon={<IconMoon size={18} />} label="End of this song" onClick={() => player.setSleep('track')} />
      {(sleep.endsAt || sleep.endOfTrack) && (
        <MenuItem icon={<IconClose size={18} />} label="Turn off timer" danger onClick={() => player.cancelSleep()} />
      )}
    </div>
  );
}

function SleepBadge() {
  const sleep = useStore(playerStore, (s) => s.sleep);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!sleep.endsAt) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [sleep.endsAt]);
  if (sleep.endOfTrack) return <span className="badge">end</span>;
  if (!sleep.endsAt) return null;
  return <span className="badge">{formatTime(Math.max(0, (sleep.endsAt - Date.now()) / 1000))}</span>;
}

/* ───────────────────────── controls ───────────────────────── */

export function PlayButton({ size = 64 }: { size?: number }) {
  const { playing, loading } = useStore(playerStore);
  return (
    <button
      className={`play-btn ${loading ? 'loading' : ''}`}
      style={{ width: size, height: size }}
      aria-label={playing ? 'Pause' : 'Play'}
      onClick={() => player.toggle()}
    >
      {playing ? <IconPause size={size * 0.56} /> : <IconPlay size={size * 0.56} style={{ marginLeft: size * 0.04 }} />}
    </button>
  );
}

function Controls({ modes = true }: { modes?: boolean }) {
  const { shuffle, repeat } = useStore(playerStore);
  if (!modes) {
    // phone: just the three transport buttons, like Apple Music. Shuffle and repeat live in Up next
    return (
      <div className="controls transport">
        <button className="icon-btn big" aria-label="Previous" onClick={() => player.prev()}>
          <IconPrev size={42} />
        </button>
        <PlayButton size={84} />
        <button className="icon-btn big" aria-label="Next" onClick={() => void player.next()}>
          <IconNext size={42} />
        </button>
      </div>
    );
  }
  return (
    <div className="controls">
      <button className={`icon-btn ${shuffle ? 'active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => player.toggleShuffle()}>
        <IconShuffle size={20} />
      </button>
      <button className="icon-btn big" aria-label="Previous" onClick={() => player.prev()}>
        <IconPrev size={40} />
      </button>
      <PlayButton size={76} />
      <button className="icon-btn big" aria-label="Next" onClick={() => void player.next()}>
        <IconNext size={40} />
      </button>
      <button
        className={`icon-btn ${repeat !== 'off' ? 'active' : ''}`}
        aria-label={`Repeat ${repeat}`}
        onClick={() => player.cycleRepeat()}
      >
        <IconRepeat size={20} />
        {repeat === 'one' && <span className="repeat-one">1</span>}
      </button>
    </div>
  );
}

/* ───────────────────────── full screen player ───────────────────────── */

export function NowPlaying() {
  const { open, view } = useStore(nowPlayingStore);
  const track = useCurrent();
  const playing = useStore(playerStore, (s) => s.playing);
  const context = useStore(playerStore, (s) => s.context);
  const via = useStore(playerStore, (s) => s.via);
  const style = useStore(settingsStore, (s) => s.playerStyle);
  const lyricsBg = useStore(settingsStore, (s) => s.lyricsBackground ?? 'fluid');
  const swipe = useRef<{ y: number } | null>(null);
  const lastFlip = useRef(0);
  const wide = useMediaQuery('(min-width: 900px)');
  const art = useDisplayArtwork(track);

  useEffect(() => {
    if (open && !track) closeNowPlaying();
  }, [open, track]);

  if (!open || !track) return null;

  const live = !!track.extra?.live;
  const setView = (v: View) => nowPlayingStore.set((s) => ({ ...s, view: s.view === v && !wide ? 'player' : v }));

  // phones: scroll / swipe up on the player brings up Up Next; scrolling back past the top of the list returns
  const listAtTop = () => (document.querySelector('.np-side-body')?.scrollTop ?? 0) <= 0;
  const flip = (to: View) => {
    if (Date.now() - lastFlip.current < 700) return;
    lastFlip.current = Date.now();
    nowPlayingStore.set((s) => ({ ...s, view: to }));
  };
  const onPlayerWheel = (e: React.WheelEvent) => {
    if (view === 'player' && e.deltaY > 20) flip('queue');
    else if (view === 'queue' && e.deltaY < -20 && listAtTop()) flip('player');
  };
  const onPlayerTouchStart = (e: React.TouchEvent) => {
    // sliders (seek, volume) keep their own drags
    swipe.current = (e.target as HTMLElement).closest('input, .lyrics') ? null : { y: e.touches[0].clientY };
  };
  const onPlayerTouchEnd = (e: React.TouchEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dy = e.changedTouches[0].clientY - start.y;
    if (view === 'player' && dy < -60) flip('queue');
    else if (view === 'queue' && dy > 80 && listAtTop()) flip('player');
  };
  // live radio has no lyrics: the side panel opens on the station list instead
  const sideView: View = wide ? (view === 'player' ? (live ? 'queue' : 'lyrics') : view) : view;
  // phones: the cover runs edge to edge behind the top bar and melts into the blurred background
  const fullArt = !wide && view === 'player' && style !== 'vinyl' && !!art;

  const playerColumn = (
    <div className="np-player">
      <div className="np-art">{fullArt ? null : style === 'vinyl' ? <Vinyl track={track} playing={playing} /> : <ClassicArt track={track} playing={playing} />}</div>
      <div className="np-info">
        <div className="np-titles">
          <Marquee className="np-title" text={track.title} />
          <Marquee className="np-artist" text={track.artist} />
        </div>
        {wide && <DownloadButton track={track} />}
        <FollowArtistButton track={track} />
        <button className={`icon-btn np-round ${track.liked ? 'active' : ''}`} aria-label="Like" aria-pressed={!!track.liked} onClick={() => void toggleLike(track)}>
          {track.liked ? <IconHeartFill size={20} /> : <IconHeart size={20} />}
        </button>
      </div>
      <SeekBar live={live} />
      <Controls modes={wide} />
      {wide ? (
        <div className="np-actions">
          <VolumeBar />
          <button className="icon-btn subtle" aria-label="Sleep timer" title="Sleep timer" onClick={() => openSheet(<SleepMenu />, 'Sleep timer')}>
            <IconMoon size={18} />
            <SleepBadge />
          </button>
          <button
            className="icon-btn subtle"
            aria-label="Equalizer"
            title="Equalizer"
            onClick={() => {
              closeNowPlaying();
              setTimeout(() => navigate('/settings/eq'), 50);
            }}
          >
            <IconEq size={18} />
          </button>
        </div>
      ) : (
        <VolumeBar />
      )}
    </div>
  );

  const sidePanel = (
    <div className="np-panel">
      <div className="np-tabs" role="tablist" aria-label="Side panel">
        <button role="tab" aria-selected={sideView === 'lyrics'} className={sideView === 'lyrics' ? 'active' : ''} onClick={() => setView('lyrics')}>
          Lyrics
        </button>
        <button role="tab" aria-selected={sideView === 'queue'} className={sideView === 'queue' ? 'active' : ''} onClick={() => setView('queue')}>
          {live ? 'Stations' : 'Up next'}
        </button>
      </div>
      <div className="np-panel-body">{sideView === 'queue' ? <QueueView /> : <LyricsView track={track} />}</div>
    </div>
  );

  const bottomBar = (
    <div className="np-bottom">
      <button className={`icon-btn ${sideView === 'lyrics' ? 'active' : ''}`} aria-label="Lyrics" aria-pressed={sideView === 'lyrics'} onClick={() => setView('lyrics')}>
        <IconLyricsBubble size={22} />
      </button>
      <button className="icon-btn" aria-label="Sleep timer" onClick={() => openSheet(<SleepMenu />, 'Sleep timer')}>
        <IconMoon size={22} />
        <SleepBadge />
      </button>
      <button
        className="icon-btn"
        aria-label="Equalizer"
        onClick={() => {
          closeNowPlaying();
          setTimeout(() => navigate('/settings/eq'), 50);
        }}
      >
        <IconEq size={22} />
      </button>
      <button className={`icon-btn ${sideView === 'queue' ? 'active' : ''}`} aria-label="Queue" aria-pressed={sideView === 'queue'} onClick={() => setView('queue')}>
        <IconPlaylist size={22} />
      </button>
    </div>
  );

  return (
    <div className={`now-playing ${wide ? 'wide' : ''} ${fullArt ? 'full-art' : ''}`} role="dialog" aria-label="Now playing">
      <div className="np-bg" style={art ? { backgroundImage: `url("${art}")` } : undefined} />
      {!wide && view === 'lyrics' && <LyricsBackdrop art={art} style={lyricsBg} />}
      {fullArt && <div className="np-reflect" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" />}
      {fullArt && (
        <div className={`np-hero ${playing ? 'playing' : ''}`} style={{ backgroundImage: `url("${art}")` }} aria-hidden="true">
          <div className="blur-veil" />
        </div>
      )}
      {!wide && <button className="np-grabber" aria-label="Close player" onClick={closeNowPlaying} />}
      <div className="np-top">
        <button className="icon-btn np-round" aria-label="Close player" onClick={closeNowPlaying}>
          <IconChevronDown size={20} />
        </button>
        <div className="np-context">
          <span className="np-context-label">Playing from</span>
          <span className="np-context-name" dir="auto">{context || 'Your library'}</span>
          {via && <span className="np-via">via {via}</span>}
        </div>
        <button className="icon-btn np-round" aria-label="More" onClick={() => openSheet(<TrackMenu track={track} />, track.title)}>
          <IconMore size={20} />
        </button>
      </div>

      {wide ? (
        <div className="np-columns">
          <div className="np-left">{playerColumn}</div>
          <div className="np-right">{sidePanel}</div>
        </div>
      ) : (
        <div className="np-mobile" onWheel={onPlayerWheel} onTouchStart={onPlayerTouchStart} onTouchEnd={onPlayerTouchEnd}>
          {view === 'player' && playerColumn}
          {view !== 'player' && (
            <div className="np-side">
              <div className="np-mini-head" onClick={() => setView('player')}>
                <Cover track={track} size={48} radius={6} />
                <div className="track-text">
                  <div className="track-title" dir="auto">{track.title}</div>
                  <div className="track-sub" dir="auto">{track.artist}</div>
                </div>
                {view === 'queue' && <PlayButton size={44} />}
                {view === 'lyrics' && (
                  <button
                    className="icon-btn np-round lbg-switch"
                    aria-label={`Lyrics background: ${LYRICS_BACKGROUNDS.find((b) => b.value === lyricsBg)?.label}. Change`}
                    title="Change background"
                    onClick={(e) => {
                      e.stopPropagation();
                      const i = LYRICS_BACKGROUNDS.findIndex((b) => b.value === lyricsBg);
                      const next = LYRICS_BACKGROUNDS[(i + 1) % LYRICS_BACKGROUNDS.length];
                      updateSettings({ lyricsBackground: next.value });
                      toast(`Background: ${next.label}`, undefined, 1400);
                    }}
                  >
                    <IconPalette size={18} />
                  </button>
                )}
              </div>
              <div className="np-side-body">{view === 'queue' ? <QueueView modes /> : <LyricsView track={track} />}</div>
              {view === 'lyrics' && (
                <div className="np-lyrics-controls">
                  <SeekBar live={!!track.extra?.live} />
                  <Controls />
                </div>
              )}
            </div>
          )}
          {bottomBar}
        </div>
      )}
    </div>
  );
}

/** Follow / unfollow the playing song's artist (their YouTube channel), right from the player. */
function FollowArtistButton({ track }: { track: Track }) {
  const channelId = typeof track.extra?.channelId === 'string' && track.extra.channelId.startsWith('UC') ? track.extra.channelId : null;
  const following = useIsFollowing(channelId, primaryArtist(track.artist) || track.artist);
  if (!channelId) return null;
  const name = primaryArtist(track.artist) || track.artist;
  return (
    <button
      className={`icon-btn np-round ${following ? 'active' : ''}`}
      aria-label={following ? `Unfollow ${name}` : `Follow ${name}`}
      aria-pressed={following}
      title={following ? `Following ${name}` : `Follow ${name}`}
      onClick={() => {
        const now = toggleFollow({ id: channelId, name });
        toast(now ? `Following ${name}` : `Unfollowed ${name}`);
      }}
    >
      {following ? <IconFollowing size={19} /> : <IconFollow size={19} />}
    </button>
  );
}

/* ───────────────────────── mini player ───────────────────────── */

export function MiniPlayer() {
  const track = useCurrent();
  const { position, duration } = useStore(timeStore);
  const wide = useMediaQuery('(min-width: 900px)');
  if (!track) return null;
  if (wide) return <PlayerBar track={track} />;
  return (
    <LiquidSurface radius={999} className="lg-mini">
    <div className="mini-player">
      <button className="mini-main" onClick={() => openNowPlaying()}>
        <Cover track={track} size={44} radius={10} />
        <div className="track-text">
          <div className="track-title" dir="auto">{track.title}</div>
          <div className="track-sub" dir="auto">{track.artist}</div>
        </div>
      </button>
      <PlayButton size={40} />
      <button className="icon-btn mini-next" aria-label="Next" onClick={() => void player.next()}>
        <IconNext size={26} />
      </button>
      <div className="mini-progress" style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} aria-hidden />
    </div>
    </LiquidSurface>
  );
}

/* ───────────────────────── desktop player bar (Apple Music "LCD": controls · song panel · volume) ───────────────────────── */

function PlayerBar({ track }: { track: Track }) {
  const { playing, loading, shuffle, repeat } = useStore(playerStore);
  const { position, duration } = useStore(timeStore);
  const view = useStore(nowPlayingStore, (s) => (s.open ? s.view : null));
  const live = !!track.extra?.live;
  const pct = duration ? (position / duration) * 100 : 0;
  return (
    <div className="player-bar">
      <div className="bar-progress">
        {live ? (
          <span>
            <span className="live-pill">LIVE</span>
          </span>
        ) : (
          <input
            className="bar-seek"
            type="range"
            min={0}
            max={duration || 1}
            step={0.5}
            value={position}
            aria-label="Seek"
            title={`${formatTime(position)} / ${formatTime(duration)}`}
            style={{ ['--pct' as string]: `${pct}%` }}
            onChange={(e) => player.seek(Number(e.target.value))}
          />
        )}
      </div>
      <div className="bar-controls">
        <button className={`bar-icon small ${shuffle ? 'active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => player.toggleShuffle()}>
          <IconShuffle size={17} />
        </button>
        <button className="bar-icon" aria-label="Previous" onClick={() => player.prev()}>
          <IconPrev size={24} />
        </button>
        <button className={`bar-play ${loading ? 'loading' : ''}`} aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>
          {playing ? <IconPause size={26} /> : <IconPlay size={26} style={{ marginLeft: 2 }} />}
        </button>
        <button className="bar-icon" aria-label="Next" onClick={() => void player.next()}>
          <IconNext size={24} />
        </button>
        <button className={`bar-icon small ${repeat !== 'off' ? 'active' : ''}`} aria-label={`Repeat ${repeat}`} onClick={() => player.cycleRepeat()}>
          <IconRepeat size={17} />
          {repeat === 'one' && <span className="repeat-one">1</span>}
        </button>
      </div>

      <div className="lcd">
        <button className="lcd-cover" aria-label="Open player" onClick={() => openNowPlaying()}>
          <Cover track={track} size={44} radius={5} />
        </button>
        <button className="lcd-text" onClick={() => openNowPlaying()}>
          <span className="lcd-title" dir="auto">{track.title}</span>
          <span className="lcd-sub" dir="auto">
            {track.artist}
            {track.album ? ` — ${track.album}` : ''}
          </span>
        </button>
        <button className={`bar-icon small lcd-like ${track.liked ? 'active' : ''}`} aria-label="Like" onClick={() => void toggleLike(track)}>
          {track.liked ? <IconHeartFill size={16} /> : <IconHeart size={16} />}
        </button>
        <button className="bar-icon small" aria-label="More" onClick={() => openSheet(<TrackMenu track={track} />, track.title)}>
          <IconMore size={18} />
        </button>
      </div>

      <div className="bar-right">
        <VolumeBar compact />
        <button
          className={`bar-icon small ${view === 'lyrics' ? 'active' : ''}`}
          aria-label="Lyrics"
          title="Lyrics"
          onClick={() => (view === 'lyrics' ? closeNowPlaying() : openNowPlaying('lyrics'))}
        >
          <IconLyricsBubble size={18} />
        </button>
        <button
          className={`bar-icon small ${view === 'queue' ? 'active' : ''}`}
          aria-label="Up next"
          title="Up next"
          onClick={() => (view === 'queue' ? closeNowPlaying() : openNowPlaying('queue'))}
        >
          <IconPlaylist size={18} />
        </button>
      </div>
    </div>
  );
}
