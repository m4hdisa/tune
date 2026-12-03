import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { lookupArtwork } from '../lib/artwork';
import { useCachedImage } from '../lib/imageCache';
import {
  addToPlaylist,
  createPlaylist,
  deleteTrack,
  downloadsStore,
  downloadTracks,
  importLocalFiles,
  libraryStore,
  removeDownload,
  toggleLike,
} from '../lib/library';
import { createStore, useStore } from '../lib/store';
import { errorText, toast, toastStore } from '../lib/toast';
import type { Track, TrackMeta } from '../lib/types';
import { player, playerStore } from '../player/player';
import { getSource } from '../sources/registry';
import { formatTime, useArtwork, useOnline } from './hooks';
import {
  IconBookmark,
  IconBookmarkFill,
  IconPlay,
  IconPlayOutline,
  IconSound,
  IconUserBold,
  IconChevronLeft,
  IconClose,
  IconDownload,
  IconHeart,
  IconHeartFill,
  IconList,
  IconMore,
  IconNote,
  IconPlus,
  IconQueue,
  IconTrash,
} from './icons';
import { navigate } from './router';

/* ───────────────────────── cover art ───────────────────────── */

function hue(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** First letters of the first two words ("Radio Navahang" → "RN", «گوگوش» → «گ»). */
function initials(text: string | undefined) {
  const words = (text ?? '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
}

export const Cover = memo(function Cover({
  track,
  url,
  seed,
  size,
  radius = 8,
  className = '',
}: {
  track?: Pick<Track, 'artworkKey' | 'title' | 'artist'> & { duration?: number; extra?: Track['extra'] };
  url?: string;
  seed?: string;
  size?: number | string;
  radius?: number;
  className?: string;
}) {
  const resolved = useArtwork(url ? { artworkKey: url } : track);
  const [failed, setFailed] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  const [foundFailed, setFoundFailed] = useState(false);
  const missing = !resolved || failed;
  const canLookup = !!track?.title && !track.extra?.live;

  // no artwork from the source: look the song up (iTunes), cached + throttled
  useEffect(() => {
    if (!missing || !canLookup || !track) return;
    let alive = true;
    void lookupArtwork({ title: track.title, artist: track.artist, duration: track.duration }).then((u) => alive && setFound(u));
    return () => {
      alive = false;
    };
  }, [missing, canLookup, track?.title, track?.artist]);

  const h = hue(seed ?? `${track?.artist}${track?.title}`);
  const style = { width: size, height: size, borderRadius: radius };
  const remote = !missing ? resolved : found && !foundFailed ? found : null;
  // covers come from the on-disk cache after the first download
  const { src, pending } = useCachedImage(remote);
  if (pending) return <div className={`cover ${className}`} style={style} aria-hidden />;
  if (src) {
    return (
      <img
        className={`cover ${className}`}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        style={style}
        onError={() => (remote === found ? setFoundFailed(true) : setFailed(true))}
      />
    );
  }
  const label = initials(track?.title ?? seed);
  const px = typeof size === 'number' ? size : 120;
  return (
    <div
      className={`cover cover-fallback ${className}`}
      style={{ ...style, background: `linear-gradient(135deg, hsl(${h} 42% 42%), hsl(${(h + 40) % 360} 48% 22%))` }}
    >
      {label ? (
        <span className="cover-initials" style={{ fontSize: Math.max(10, px * 0.34) }} dir="auto">
          {label}
        </span>
      ) : (
        <IconNote size={Math.max(14, px * 0.38)} />
      )}
    </div>
  );
});

/* ───────────────────────── bottom sheets ───────────────────────── */

const sheetStore = createStore<{ title?: string; content: ReactNode } | null>(null);

export function openSheet(content: ReactNode, title?: string) {
  sheetStore.set({ content, title });
}

export function closeSheet() {
  sheetStore.set(null);
}

export function SheetHost() {
  const sheet = useStore(sheetStore);
  if (!sheet) return null;
  return (
    <div className="sheet-backdrop" onClick={closeSheet}>
      <div className="sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        {sheet.title && <div className="sheet-title">{sheet.title}</div>}
        <div className="sheet-body">{sheet.content}</div>
      </div>
    </div>
  );
}

export function MenuItem({
  icon,
  label,
  onClick,
  danger,
  disabled,
}: {
  icon?: ReactNode;
  label: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      className={`menu-item ${danger ? 'danger' : ''}`}
      disabled={disabled}
      onClick={() => {
        closeSheet();
        onClick();
      }}
    >
      <span className="menu-icon">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

/* ───────────────────────── toasts ───────────────────────── */

export function Toasts() {
  const toasts = useStore(toastStore);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && (
            <button className="toast-action" onClick={t.action.run}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ───────────────────────── small controls ───────────────────────── */

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="toggle-knob" />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, text, children }: { icon?: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="empty-title">{title}</div>
      {text && <div className="empty-text">{text}</div>}
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, actions, back }: { title: ReactNode; actions?: ReactNode; back?: boolean }) {
  return (
    <header className="page-header">
      {back && (
        <button className="icon-btn" aria-label="Back" onClick={() => history.back()}>
          <IconChevronLeft />
        </button>
      )}
      <h1>{title}</h1>
      <div className="page-actions">{actions}</div>
    </header>
  );
}

/** Button that opens the file picker for music files and imports them. */
export function AddFilesButton({ className = 'btn', label = 'Add music files' }: { className?: string; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <>
      <button className={className} onClick={() => input.current?.click()} disabled={!!busy}>
        <IconPlus size={18} /> {busy ?? label}
      </button>
      <input
        ref={input}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.flac,.ogg,.opus,.wav,.webm"
        multiple
        hidden
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (!files.length) return;
          try {
            setBusy('Adding…');
            const r = await importLocalFiles(files, (d, t) => setBusy(`Adding ${d}/${t}…`));
            toast(
              `Added ${r.added} song${r.added === 1 ? '' : 's'}` +
                (r.skipped ? `, ${r.skipped} already in library` : '') +
                (r.ignored ? `, ${r.ignored} not audio` : ''),
            );
          } catch (err) {
            toast(errorText(err));
          } finally {
            setBusy(null);
          }
        }}
      />
    </>
  );
}

/* ───────────────────────── tracks ───────────────────────── */

function DownloadBadge({ track }: { track: Track }) {
  const progress = useStore(downloadsStore, (s) => s[track.id]);
  if (progress !== undefined) {
    return (
      <span className="dl-ring" title="Downloading" style={{ ['--p' as string]: `${Math.round(progress * 100)}%` }} />
    );
  }
  if (track.offline && track.sourceId !== 'local') {
    return (
      <span className="dl-done" title="Available offline">
        <IconDownload size={12} />
      </span>
    );
  }
  return null;
}

export function TrackRow({
  track,
  index,
  onPlay,
  extraMenu,
  showIndex,
}: {
  track: Track;
  index?: number;
  onPlay: () => void;
  extraMenu?: ReactNode;
  showIndex?: boolean;
}) {
  const stored = useStore(libraryStore, (s) => s.tracks[track.id]) ?? track;
  const isCurrent = useStore(playerStore, (s) => s.queue[s.index]?.id === track.id);
  const playing = useStore(playerStore, (s) => s.playing);
  const online = useOnline();
  // `blocked` = the source already told us this video is unavailable
  const blocked = !!stored.extra?.blocked;
  const unavailable = (!online && !stored.offline) || blocked;

  const popularity = Number(stored.extra?.popularity) || 0;
  const live = !!stored.extra?.live;

  return (
    <div className={`track-row ${isCurrent ? 'current' : ''} ${unavailable ? 'unavailable' : ''}`}>
      {showIndex && index !== undefined && <span className="track-index">{String(index + 1).padStart(2, '0')}</span>}
      <button
        className="track-main"
        onClick={onPlay}
        disabled={unavailable}
        title={blocked ? 'YouTube marks this video as unavailable (blocked or removed)' : undefined}
      >
        <div className="track-cover">
          <Cover track={stored} size={58} radius={10} />
          {isCurrent ? (
            <span className={`eq-bars ${playing ? 'playing' : ''}`} aria-hidden>
              <i />
              <i />
              <i />
            </span>
          ) : (
            <span className="row-play" aria-hidden>
              <IconPlay size={14} />
            </span>
          )}
        </div>
        <div className="track-text">
          <div className="track-line">
            <span className="track-title" dir="auto">
              {stored.title}
            </span>
            <span className="track-dot" aria-hidden />
            <span className="track-artist-inline" dir="auto">
              <IconUserBold size={14} />
              {stored.artist}
            </span>
          </div>
          <div className="track-sub" dir="auto">
            {stored.liked && <IconHeartFill size={11} className="liked-mark" />}
            <DownloadBadge track={stored} />
            <span>{stored.artist}</span>
          </div>
        </div>
      </button>
      <span className="track-plays">
        {popularity > 0 && (
          <>
            <IconPlayOutline size={22} />
            {compact(popularity)} {live ? 'Listeners' : 'Plays'}
          </>
        )}
      </span>
      <span className="track-dur">
        {live ? (
          <span className="live-pill">LIVE</span>
        ) : (
          <>
            <IconSound size={22} />
            {formatTime(stored.duration)}
          </>
        )}
      </span>
      <span className="track-duration">{live ? <span className="live-pill">LIVE</span> : formatTime(stored.duration)}</span>
      <button className={`icon-btn subtle track-save ${stored.liked ? 'active' : ''}`} aria-label={stored.liked ? 'Remove from liked' : 'Like'} onClick={() => void toggleLike(stored)}>
        {stored.liked ? <IconBookmarkFill size={20} /> : <IconBookmark size={20} />}
      </button>
      <button
        className="icon-btn subtle"
        aria-label="More"
        onClick={() => openSheet(<TrackMenu track={stored} extra={extraMenu} />, stored.title)}
      >
        <IconMore size={20} />
      </button>
    </div>
  );
}

const compactFmt = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const compact = (n: number) => compactFmt.format(n);

export function TrackMenu({ track, extra }: { track: Track; extra?: ReactNode }) {
  const source = getSource(track.sourceId);
  const inLibrary = !!libraryStore.get().tracks[track.id];
  const downloading = downloadsStore.get()[track.id] !== undefined;
  return (
    <div className="menu">
      <div className="menu-head">
        <Cover track={track} size={52} radius={6} />
        <div>
          <div className="track-title" dir="auto">{track.title}</div>
          <div className="track-sub" dir="auto">
            {track.artist}
            {track.album ? ` · ${track.album}` : ''}
          </div>
          <div className="menu-source">{source?.name ?? track.sourceId}</div>
        </div>
      </div>
      <MenuItem icon={<IconQueue size={20} />} label="Play next" onClick={() => player.playNext([track])} />
      <MenuItem icon={<IconList size={20} />} label="Add to queue" onClick={() => player.addToQueue([track])} />
      <MenuItem
        icon={track.liked ? <IconHeartFill size={20} /> : <IconHeart size={20} />}
        label={track.liked ? 'Remove from liked' : 'Like'}
        onClick={() => void toggleLike(track)}
      />
      <MenuItem
        icon={<IconPlus size={20} />}
        label="Add to playlist…"
        onClick={() => setTimeout(() => openSheet(<AddToPlaylist tracks={[track]} />, 'Add to playlist'), 0)}
      />
      {track.sourceId !== 'local' && source?.capabilities.download && !track.offline && (
        <MenuItem
          icon={<IconDownload size={20} />}
          label={downloading ? 'Downloading…' : 'Download for offline'}
          disabled={downloading}
          onClick={() => downloadTracks([track])}
        />
      )}
      {track.sourceId !== 'local' && track.offline && (
        <MenuItem icon={<IconTrash size={20} />} label="Remove download" onClick={() => void removeDownload(track)} />
      )}
      {typeof track.extra?.channelId === 'string' && track.extra.channelId.startsWith('UC') && (
        <MenuItem
          icon={<IconUserBold size={20} />}
          label="Go to artist"
          onClick={() => navigate(`/yt/channel/${String(track.extra?.channelId)}`)}
        />
      )}
      {extra}
      {inLibrary && (
        <MenuItem
          icon={<IconTrash size={20} />}
          label={track.sourceId === 'local' ? 'Delete from device' : 'Remove from library'}
          danger
          onClick={() => {
            if (confirm(`Remove "${track.title}" from your library?`)) void deleteTrack(track.id);
          }}
        />
      )}
    </div>
  );
}

export function AddToPlaylist({ tracks }: { tracks: Track[] }) {
  const playlists = useStore(libraryStore, (s) => s.playlists);
  const list = Object.values(playlists).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="menu">
      <MenuItem
        icon={<IconPlus size={20} />}
        label="New playlist"
        onClick={async () => {
          const name = prompt('Playlist name');
          if (!name) return;
          const p = await createPlaylist(name, tracks);
          toast(`Created "${p.name}"`, { label: 'Open', run: () => navigate(`/playlist/${p.id}`) });
        }}
      />
      {list.map((p) => (
        <MenuItem
          key={p.id}
          icon={<IconList size={20} />}
          label={
            <>
              {p.name} <span className="dim">· {p.items.length}</span>
            </>
          }
          onClick={async () => {
            await addToPlaylist(p.id, tracks);
            toast(`Added to "${p.name}"`);
          }}
        />
      ))}
    </div>
  );
}

/** A playlist song no enabled source has yet. */
export function MissingRow({ meta, onRemove }: { meta: TrackMeta; onRemove?: () => void }) {
  return (
    <div className="track-row missing">
      <div className="track-main" aria-disabled>
        <div className="track-cover">
          <Cover url={meta.artwork} seed={meta.artist + meta.title} size={46} radius={6} />
        </div>
        <div className="track-text">
          <div className="track-title" dir="auto">
            {meta.title}
          </div>
          <div className="track-sub" dir="auto">
            <span className="missing-tag">Missing</span>
            <span>{meta.artist}</span>
          </div>
        </div>
      </div>
      <span className="track-duration">{formatTime(meta.duration)}</span>
      {onRemove ? (
        <button className="icon-btn subtle" aria-label="Remove" onClick={onRemove}>
          <IconClose size={18} />
        </button>
      ) : (
        <span style={{ width: 40 }} />
      )}
    </div>
  );
}

export function ProgressBar({ value, max }: { value: number; max: number }) {
  return (
    <div className="progress-bar" role="progressbar" aria-valuenow={value} aria-valuemax={max}>
      <div style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} />
    </div>
  );
}
