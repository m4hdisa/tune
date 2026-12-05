import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { lookupArtwork } from '../lib/artwork';
import { useCoverTint } from '../lib/color';
import { toggleFollow, useIsFollowing } from '../lib/follows';
import { primaryArtist } from '../lib/taste';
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
import { formatTime, useArtwork, useDisplayArtwork, useOnline } from './hooks';
import {
  IconYoutube,
  IconSoundcloud,
  IconPlay,
  IconShuffle,
  IconUserBold,
  IconFollow,
  IconFollowing,
  IconChevronLeftBold,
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
  IconChevronRightBold,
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
  artist,
  fallback,
}: {
  track?: Pick<Track, 'artworkKey' | 'title' | 'artist'> & { duration?: number; extra?: Track['extra'] };
  url?: string;
  seed?: string;
  size?: number | string;
  radius?: number;
  className?: string;
  /** No picture: a person silhouette instead of initials (artists). */
  artist?: boolean;
  /** No picture: show this instead (e.g. the artist's song cover). */
  fallback?: ReactNode;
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
  // YouTube's 4:3 video thumbnails carry black bars above and below the 16:9 picture
  const letterboxed = !!remote && remote.includes('ytimg.com/vi') && /(hq|sd)default\.(jpg|webp)/.test(remote);
  if (pending) return <div className={`cover ${className}`} style={style} aria-hidden />;
  if (src) {
    return (
      <img
        className={`cover ${letterboxed ? 'letterboxed' : ''} ${className}`}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        style={style}
        onError={() => (remote === found ? setFoundFailed(true) : setFailed(true))}
      />
    );
  }
  if (fallback) return <>{fallback}</>;
  const px = typeof size === 'number' ? size : 120;
  if (artist) {
    return (
      <div className={`cover cover-fallback artist ${className}`} style={style} aria-hidden>
        <IconUserBold size={Math.max(16, px * 0.46)} />
      </div>
    );
  }
  const label = initials(track?.title ?? seed);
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

/** Loading placeholder shaped like track rows. */
export function SkeletonRows({ count = 6 }: { count?: number }) {
  return (
    <div className="skeleton-rows" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-row" style={{ ['--i' as string]: i }}>
          <span className="skeleton-cover" />
          <span className="skeleton-text">
            <span className="skeleton-line" />
            <span className="skeleton-line short" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Loading placeholder shaped like a collection page: big cover, title, the two buttons, then songs. */
export function CollectionSkeleton() {
  return (
    <div className="collection-skeleton" aria-hidden>
      <div className="skeleton-hero-art" />
      <div className="skeleton-hero-info">
        <span className="skeleton-line title" />
        <span className="skeleton-line short" />
        <div className="skeleton-actions">
          <span />
          <span />
        </div>
      </div>
      <SkeletonRows count={8} />
    </div>
  );
}

/** "Follow artist" in a song's ⋯ menu. */
function FollowMenuItem({ id, name }: { id: string; name: string }) {
  const following = useIsFollowing(id, name);
  return (
    <MenuItem
      icon={following ? <IconFollowing size={20} /> : <IconFollow size={20} />}
      label={following ? `Unfollow ${name}` : `Follow ${name}`}
      onClick={() => {
        const now = toggleFollow({ id, name });
        toast(now ? `Following ${name}` : `Unfollowed ${name}`);
      }}
    />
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

/**
 * Apple large-title header. `back` adds a round glass back button; `floating`
 * lays the buttons over a full-bleed collection hero (no title in the bar).
 */
export function PageHeader({
  title,
  actions,
  back,
  floating,
}: {
  title: ReactNode;
  actions?: ReactNode;
  back?: boolean;
  floating?: boolean;
}) {
  return (
    <header className={`page-header ${back ? 'with-back' : ''} ${floating ? 'floating' : ''}`}>
      {back && (
        <button className="round-btn" aria-label="Back" onClick={() => history.back()}>
          <IconChevronLeftBold size={18} />
        </button>
      )}
      <h1 dir="auto">{title}</h1>
      <div className="page-actions">{actions}</div>
    </header>
  );
}

/** Apple section header: bold title, optional "›" when the title opens a page. */
export function SectionHeader({ title, onMore, moreLabel, right }: { title: ReactNode; onMore?: () => void; moreLabel?: string; right?: ReactNode }) {
  return (
    <div className="section-row">
      {onMore && !moreLabel ? (
        <button className="section-title link" onClick={onMore}>
          {title}
          <IconChevronRightBold size={18} className="section-chevron" />
        </button>
      ) : (
        <h2 className="section-title">{title}</h2>
      )}
      {onMore && moreLabel && (
        <button className="link-btn" onClick={onMore}>
          {moreLabel}
        </button>
      )}
      {right}
    </div>
  );
}

/**
 * Album / playlist header, Apple Music style.
 * Phones: the cover runs edge to edge and melts into a blurred copy of itself,
 * centred title, subtitle in the accent, then [shuffle] [Play] [extra] (Chroma layout).
 * Wide screens: cover on the left, text and Play / Shuffle pills beside it.
 */
export function CollectionHero({
  art,
  backdropTrack,
  backdropUrl,
  title,
  subtitle,
  meta,
  description,
  playable,
  onPlay,
  onShuffle,
  extra,
}: {
  art: ReactNode;
  backdropTrack?: Track;
  backdropUrl?: string;
  title: string;
  subtitle?: ReactNode;
  meta?: ReactNode;
  description?: string;
  playable: boolean;
  onPlay: () => void;
  onShuffle: () => void;
  extra?: ReactNode;
}) {
  const fromTrack = useDisplayArtwork(backdropUrl ? undefined : backdropTrack);
  const fromUrl = useCachedImage(backdropUrl ?? null).src;
  const backdrop = fromUrl ?? fromTrack;
  // phones: the page under the cover takes the cover's main colour, a little darker (Apple Music artist pages)
  const tint = useCoverTint(backdrop);
  const text = description?.replace(/<[^>]+>/g, '').trim();
  const heroRef = useRef<HTMLDivElement>(null);

  // phones: the cover stays pinned behind the page and melts into a blurred background as the list scrolls over it
  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const h = el.querySelector<HTMLElement>('.hero-art-spacer')?.offsetHeight || window.innerWidth;
      el.style.setProperty('--hero-p', Math.min(1, Math.max(0, window.scrollY / (h * 0.85))).toFixed(3));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className={`collection-hero ${tint ? 'tinted' : ''}`} ref={heroRef}>
      {tint && (
        <div
          className="collection-tint only-narrow"
          style={{ ['--tint-dark' as string]: tint.dark, ['--tint-light' as string]: tint.light }}
          aria-hidden
        />
      )}
      <div className={`hero-backdrop ${backdrop ? 'on' : ''}`} style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined} aria-hidden />
      <div className="hero-art-spacer only-narrow" aria-hidden />
      <div className="hero-art">
        {art}
        <div className="blur-veil only-narrow" aria-hidden />
      </div>
      <div className="hero-info">
        <h1 className="hero-title" dir="auto">
          {title}
        </h1>
        {subtitle && (
          <div className="hero-subtitle" dir="auto">
            {subtitle}
          </div>
        )}
        {meta && <div className="hero-meta">{meta}</div>}
        {text && (
          <p className="hero-desc" dir="auto">
            {text.slice(0, 300)}
          </p>
        )}
        <div className="hero-actions">
          <button className="hero-circle only-narrow" aria-label="Shuffle" disabled={!playable} onClick={onShuffle}>
            <IconShuffle size={18} />
          </button>
          <button className="hero-pill primary" disabled={!playable} onClick={onPlay}>
            <IconPlay size={16} /> Play
          </button>
          <button className="hero-pill only-wide" disabled={!playable} onClick={onShuffle}>
            <IconShuffle size={16} /> Shuffle
          </button>
          {extra}
        </div>
      </div>
    </div>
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

/** YouTube / SoundCloud logo in front of a song's name: where it plays from. Nothing for other sources. */
function SourceLogo({ sourceId }: { sourceId: string }) {
  const kind = getSource(sourceId)?.kind;
  if (kind === 'youtube') return <IconYoutube size={15} className="source-logo yt" />;
  if (kind === 'soundcloud') return <IconSoundcloud size={15} className="source-logo sc" />;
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

  const live = !!stored.extra?.live;

  return (
    <div className={`track-row ${isCurrent ? 'current' : ''} ${unavailable ? 'unavailable' : ''} ${showIndex ? 'numbered' : ''}`}>
      {showIndex && index !== undefined && <span className="track-index">{index + 1}</span>}
      <button
        className="track-main"
        onClick={onPlay}
        disabled={unavailable}
        title={blocked ? 'YouTube marks this video as unavailable (blocked or removed)' : undefined}
      >
        <div className="track-cover">
          <Cover track={stored} size={48} radius={6} />
          {isCurrent ? (
            <span className={`eq-bars ${playing ? 'playing' : ''}`} aria-hidden>
              <i />
              <i />
              <i />
            </span>
          ) : (
            <span className="row-play" aria-hidden>
              <IconPlay size={16} />
            </span>
          )}
        </div>
        <div className="track-text">
          <div className="track-title" dir="auto">
            <SourceLogo sourceId={stored.sourceId} />
            {stored.title}
          </div>
          <div className="track-sub" dir="auto">
            {stored.liked && <IconHeartFill size={11} className="liked-mark" />}
            <DownloadBadge track={stored} />
            <span>{stored.artist}</span>
          </div>
        </div>
      </button>
      <span className="track-col artist" dir="auto">
        {stored.artist}
      </span>
      <span className="track-col album" dir="auto">
        {stored.album ?? ''}
      </span>
      <button
        className={`icon-btn subtle track-like ${stored.liked ? 'active' : ''}`}
        aria-label={stored.liked ? 'Remove from liked' : 'Like'}
        onClick={() => void toggleLike(stored)}
      >
        {stored.liked ? <IconHeartFill size={16} /> : <IconHeart size={16} />}
      </button>
      <span className="track-duration">{live ? <span className="live-pill">LIVE</span> : formatTime(stored.duration)}</span>
      <button
        className="icon-btn subtle track-more"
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

/**
 * Songs the app cannot store itself here (YouTube in a browser: its servers do not let a web page read the
 * audio) open as an audio file in a new tab, where the browser's own player saves it (⋮ → Download).
 * The tab is opened right away, inside the tap, so popup blockers let it through; the address follows.
 */
async function saveAudioFile(track: Track) {
  const tab = window.open('', '_blank');
  try {
    const source = getSource(track.sourceId);
    if (!source) throw new Error('The source of this song is disabled or removed');
    const url = await source.getStreamUrl(track);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener');
    }
    toast('Opened the audio in a new tab: use ⋮ → Download there to save it.');
  } catch (err) {
    tab?.close();
    toast(errorText(err));
  }
}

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
      {track.sourceId !== 'local' && source && !source.capabilities.download && !track.offline && (
        <MenuItem icon={<IconDownload size={20} />} label="Save audio file" onClick={() => void saveAudioFile(track)} />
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
      {typeof track.extra?.scUserId === 'string' && (
        <MenuItem icon={<IconUserBold size={20} />} label="Go to artist" onClick={() => navigate(`/sc/user/${String(track.extra?.scUserId)}`)} />
      )}
      {typeof track.extra?.scUserId === 'string' && (
        <FollowMenuItem id={`sc:${track.extra.scUserId}`} name={String(track.extra.scUser || track.artist)} />
      )}
      {typeof track.extra?.channelId === 'string' && track.extra.channelId.startsWith('UC') && (
        <FollowMenuItem id={track.extra.channelId} name={primaryArtist(track.artist) || track.artist} />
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
          <Cover url={meta.artwork} seed={meta.artist + meta.title} size={48} radius={6} />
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
