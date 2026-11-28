import { useEffect, useRef, useState } from 'react';
import { downloadsStore, downloadTracks, removeDownload, toggleLike } from '../lib/library';
import { getSource } from '../sources/registry';
import { activeLine, getLyrics, saveManualLyrics } from '../lib/lyrics';
import { hasPersian } from '../lib/persian';
import { settingsStore } from '../lib/settings';
import { createStore, useStore } from '../lib/store';
import type { Lyrics, Track } from '../lib/types';
import { player, playerStore, timeStore, volumeSupported } from '../player/player';
import { closeSheet, Cover, MenuItem, openSheet, TrackMenu } from './components';
import { formatTime, useDisplayArtwork, useMediaQuery } from './hooks';
import {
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
  IconLyrics,
  IconMoon,
  IconMore,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconQueue,
  IconRepeat,
  IconShuffle,
} from './icons';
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
  if (!lyrics) return <div className="lyrics-msg">Looking for lyrics… <span className="spinner" /></div>;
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
              l.text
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

export function QueueView() {
  const { queue, index, context } = useStore(playerStore);
  const upcoming = queue.slice(index + 1);
  return (
    <div className="queue">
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
      {upcoming.map((t, k) => (
        <QueueRow key={`${t.id}-${index + 1 + k}`} track={t} i={index + 1 + k} />
      ))}
      {!upcoming.length && (
        <div className="dim small" style={{ padding: '8px 4px' }}>
          {settingsStore.get().autoplay ? 'Autoplay will continue with songs from your library.' : 'Nothing queued.'}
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
      {playing ? <IconPause size={size * 0.42} /> : <IconPlay size={size * 0.42} style={{ marginLeft: size * 0.04 }} />}
    </button>
  );
}

function Controls() {
  const { shuffle, repeat } = useStore(playerStore);
  return (
    <div className="controls">
      <button className={`icon-btn ${shuffle ? 'active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => player.toggleShuffle()}>
        <IconShuffle size={20} />
      </button>
      <button className="icon-btn big" aria-label="Previous" onClick={() => player.prev()}>
        <IconPrev size={30} />
      </button>
      <PlayButton size={72} />
      <button className="icon-btn big" aria-label="Next" onClick={() => void player.next()}>
        <IconNext size={30} />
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
  const style = useStore(settingsStore, (s) => s.playerStyle);
  const wide = useMediaQuery('(min-width: 900px)');
  const art = useDisplayArtwork(track);

  useEffect(() => {
    if (open && !track) closeNowPlaying();
  }, [open, track]);

  if (!open || !track) return null;

  const live = !!track.extra?.live;
  const setView = (v: View) => nowPlayingStore.set((s) => ({ ...s, view: s.view === v && !wide ? 'player' : v }));
  // live radio has no lyrics: the side panel opens on the station list instead
  const sideView: View = wide ? (view === 'player' ? (live ? 'queue' : 'lyrics') : view) : view;

  const playerColumn = (
    <div className="np-player">
      <div className="np-art">{style === 'vinyl' ? <Vinyl track={track} playing={playing} /> : <ClassicArt track={track} playing={playing} />}</div>
      <div className="np-info">
        <div className="np-titles">
          <div className="np-title" dir="auto">{track.title}</div>
          <div className="np-artist" dir="auto">{track.artist}</div>
        </div>
        <DownloadButton track={track} />
        <button className={`icon-btn ${track.liked ? 'active' : ''}`} aria-label="Like" onClick={() => void toggleLike(track)}>
          {track.liked ? <IconHeartFill size={24} /> : <IconHeart size={24} />}
        </button>
      </div>
      <SeekBar live={live} />
      <Controls />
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
      <button className={`icon-btn ${sideView === 'lyrics' ? 'active' : ''}`} aria-label="Lyrics" onClick={() => setView('lyrics')}>
        <IconLyrics size={20} />
      </button>
      <button className="icon-btn" aria-label="Sleep timer" onClick={() => openSheet(<SleepMenu />, 'Sleep timer')}>
        <IconMoon size={20} />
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
        <IconEq size={20} />
      </button>
      <button className={`icon-btn ${sideView === 'queue' ? 'active' : ''}`} aria-label="Queue" onClick={() => setView('queue')}>
        <IconQueue size={20} />
      </button>
    </div>
  );

  return (
    <div className={`now-playing ${wide ? 'wide' : ''}`} role="dialog" aria-label="Now playing">
      <div className="np-bg" style={art ? { backgroundImage: `url("${art}")` } : undefined} />
      {!wide && <button className="np-grabber" aria-label="Close player" onClick={closeNowPlaying} />}
      <div className="np-top">
        <button className="icon-btn" aria-label="Close player" onClick={closeNowPlaying}>
          <IconChevronDown size={26} />
        </button>
        <div className="np-context">
          <span className="np-context-label">Playing from</span>
          <span className="np-context-name" dir="auto">{context || 'Your library'}</span>
        </div>
        <button className="icon-btn" aria-label="More" onClick={() => openSheet(<TrackMenu track={track} />, track.title)}>
          <IconMore size={22} />
        </button>
      </div>

      {wide ? (
        <div className="np-columns">
          <div className="np-left">{playerColumn}</div>
          <div className="np-right">{sidePanel}</div>
        </div>
      ) : (
        <div className="np-mobile">
          {view === 'player' && playerColumn}
          {view !== 'player' && (
            <div className="np-side">
              <div className="np-mini-head" onClick={() => setView('player')}>
                <Cover track={track} size={48} radius={6} />
                <div className="track-text">
                  <div className="track-title" dir="auto">{track.title}</div>
                  <div className="track-sub" dir="auto">{track.artist}</div>
                </div>
                <PlayButton size={44} />
              </div>
              <div className="np-side-body">{view === 'queue' ? <QueueView /> : <LyricsView track={track} />}</div>
              {view === 'lyrics' && <SeekBar live={!!track.extra?.live} />}
            </div>
          )}
          {bottomBar}
        </div>
      )}
    </div>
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
    <div className="mini-player">
      <div className="mini-progress" style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} />
      <button className="mini-main" onClick={() => openNowPlaying()}>
        <Cover track={track} size={42} radius={6} />
        <div className="track-text">
          <div className="track-title" dir="auto">{track.title}</div>
          <div className="track-sub" dir="auto">{track.artist}</div>
        </div>
      </button>
      <button className="icon-btn" aria-label="Like" onClick={() => void toggleLike(track)}>
        {track.liked ? <IconHeartFill size={20} className="liked-mark" /> : <IconHeart size={20} />}
      </button>
      <PlayButton size={40} />
      <button className="icon-btn" aria-label="Next" onClick={() => void player.next()}>
        <IconNext size={22} />
      </button>
    </div>
  );
}

/* ───────────────────────── desktop player bar (Figma: black gradient, centered controls) ───────────────────────── */

function PlayerBar({ track }: { track: Track }) {
  const { playing, loading, shuffle, repeat } = useStore(playerStore);
  const { position, duration } = useStore(timeStore);
  const live = !!track.extra?.live;
  return (
    <div className="player-bar">
      <button className="bar-track" onClick={() => openNowPlaying()}>
        <span className="bar-cover">
          <Cover track={track} size={48} radius={10} />
        </span>
        <span className="bar-text">
          <span className="bar-title" dir="auto">{track.title}</span>
          <span className="bar-artist" dir="auto">{track.artist}</span>
        </span>
      </button>

      <div className="bar-center">
        <div className="bar-controls">
          <button className={`bar-icon small ${shuffle ? 'active' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => player.toggleShuffle()}>
            <IconShuffle size={18} />
          </button>
          <button className="bar-icon" aria-label="Previous" onClick={() => player.prev()}>
            <IconPrev size={22} />
          </button>
          <button className={`bar-play ${loading ? 'loading' : ''}`} aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>
            {playing ? <IconPause size={20} /> : <IconPlay size={20} style={{ marginLeft: 2 }} />}
          </button>
          <button className="bar-icon" aria-label="Next" onClick={() => void player.next()}>
            <IconNext size={22} />
          </button>
          <button className={`bar-icon small ${repeat !== 'off' ? 'active' : ''}`} aria-label={`Repeat ${repeat}`} onClick={() => player.cycleRepeat()}>
            <IconRepeat size={18} />
            {repeat === 'one' && <span className="repeat-one">1</span>}
          </button>
        </div>
        <div className="bar-progress">
          <span className="bar-time">{formatTime(position)}</span>
          {live ? (
            <span className="bar-live-line" />
          ) : (
            <input
              className="bar-seek"
              type="range"
              min={0}
              max={duration || 1}
              step={0.5}
              value={position}
              aria-label="Seek"
              style={{ ['--pct' as string]: `${duration ? (position / duration) * 100 : 0}%` }}
              onChange={(e) => player.seek(Number(e.target.value))}
            />
          )}
          <span className="bar-time">{live ? <span className="live-pill">LIVE</span> : formatTime(duration)}</span>
        </div>
      </div>

      <div className="bar-right">
        <button className={`bar-icon small ${track.liked ? 'active' : ''}`} aria-label="Like" onClick={() => void toggleLike(track)}>
          {track.liked ? <IconHeartFill size={18} className="liked-mark" /> : <IconHeart size={18} />}
        </button>
        <VolumeBar compact />
        <button className="bar-icon small" aria-label="Open player" onClick={() => openNowPlaying()}>
          <IconChevronDown size={18} style={{ transform: 'rotate(180deg)' }} />
        </button>
      </div>
    </div>
  );
}

