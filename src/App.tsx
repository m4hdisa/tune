import { useEffect, useMemo, useState } from 'react';
import { followName, followPath, useFollows } from './lib/follows';
import { createPlaylist, isMissing, libraryStore } from './lib/library';
import { settingsStore, updateSettings } from './lib/settings';
import { useStore } from './lib/store';
import { playerStore } from './player/player';
import { SheetHost, Toasts } from './ui/components';
import { useDisplayArtwork, useMediaQuery } from './ui/hooks';
import {
  IconChevronRight,
  IconCloudSlash,
  IconDownloadBold,
  IconEqBold,
  IconHeartFill,
  IconHomeTab,
  IconImportBold,
  IconLibraryTab,
  IconMoonFill,
  IconNote,
  IconPlus,
  IconRadioTab,
  IconSearch,
  IconSearchTab,
  IconSettingBold,
  IconSun,
} from './ui/icons';
import { MiniPlayer, NowPlaying } from './ui/NowPlaying';
import { HomePage, LibraryPage, PlaylistCover, SearchPage } from './ui/pages/Browse';
import { ImportPage } from './ui/pages/Import';
import { RadioPage } from './ui/pages/Radio';
import { MissingPage, PlaylistPage } from './ui/pages/Playlist';
import { EqualizerPage, SettingsPage } from './ui/pages/Settings';
import { YoutubeChannelPage, YoutubePlaylistPage } from './ui/pages/Youtube';
import { SoundCloudPlaylistPage, SoundCloudUserPage } from './ui/pages/SoundCloud';
import { RowArrows } from './ui/RowArrows';
import { match, navigate, useRoute } from './ui/router';
import { LiquidSurface } from './ui/LiquidSurface';

function Page({ route }: { route: string }) {
  let m: Record<string, string> | null;
  if (route === '/' || route === '') return <HomePage />;
  if (route === '/search') return <SearchPage />;
  if (route === '/library') return <LibraryPage tab="home" />;
  if ((m = match('/library/:tab', route))) {
    const tab = m.tab as 'songs' | 'liked' | 'offline' | 'playlists' | 'artists' | 'following';
    return <LibraryPage tab={['songs', 'liked', 'offline', 'playlists', 'artists', 'following'].includes(tab) ? tab : 'home'} />;
  }
  if ((m = match('/playlist/:id', route))) return <PlaylistPage id={m.id} />;
  if ((m = match('/yt/playlist/:id', route))) return <YoutubePlaylistPage id={m.id} />;
  if ((m = match('/yt/channel/:id', route))) return <YoutubeChannelPage id={m.id} />;
  if ((m = match('/sc/user/:id', route))) return <SoundCloudUserPage id={m.id} />;
  if ((m = match('/sc/playlist/:id', route))) return <SoundCloudPlaylistPage id={m.id} />;
  if (route.startsWith('/import')) return <ImportPage />;
  if (route === '/remix' || route === '/radio') return <RadioPage />;
  if (route === '/missing') return <MissingPage />;
  if (route === '/settings/eq') return <EqualizerPage />;
  if (route === '/settings') return <SettingsPage />;
  return <HomePage />;
}

/** Phone tab bar (iOS 26 Music): three tabs in one glass capsule, Search in its own circle. */
const NAV = [
  { path: '/', label: 'Home', icon: IconHomeTab },
  { path: '/remix', label: 'Remix', icon: IconRadioTab },
  { path: '/library', label: 'Library', icon: IconLibraryTab },
];

const isActive = (path: string, route: string) =>
  path === '/'
    ? route === '/' || route === ''
    : path === '/library'
      ? route.startsWith('/library') || route.startsWith('/playlist') || route === '/missing' || route.startsWith('/import')
      : route.startsWith(path);

/* ───────────────────────── sidebar (Apple Music: glass panel, red glyphs) ───────────────────────── */

/** The app icon (the glass "t") beside the name; only the icon shows when the sidebar is narrow. */
const BRAND_ICON = `${import.meta.env.BASE_URL}icons/icon-192.png`;

function SideLink({
  active,
  icon,
  label,
  count,
  live,
  onClick,
}: {
  active?: boolean;
  icon: React.ReactNode;
  label: string;
  count?: number;
  live?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`side-link ${active ? 'active' : ''}`}
      aria-current={active ? 'page' : undefined}
      title={label}
      onClick={onClick}
    >
      <span className="side-icon">{icon}</span>
      <span className="side-text" dir="auto">
        {label}
      </span>
      {live && <span className="side-live on" aria-label="Playing" />}
      {count !== undefined && count > 0 && <span className="side-count">{count}</span>}
    </button>
  );
}

/** A followed artist's round photo, or their initial while there is none. */
function SideAvatar({ name, thumb }: { name: string; thumb?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="side-avatar" aria-hidden>
      {thumb && !broken ? <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <span>{[...name.trim()][0]?.toUpperCase() ?? '♪'}</span>}
    </span>
  );
}

const SIDE_ARTISTS = 4;

/** The artists they follow, newest first: a quick way back to each one's page. */
function SideArtists({ route }: { route: string }) {
  const follows = useFollows();
  if (!follows.length) return null;
  const shown = follows.slice(0, SIDE_ARTISTS);
  return (
    <>
      <div className="side-heading">
        <span>Artists</span>
      </div>
      <nav className="side-group" aria-label="Artists you follow">
        {shown.map((f) => {
          const name = followName(f.name);
          return (
            <SideLink
              key={f.id}
              active={route === followPath(f)}
              icon={<SideAvatar name={name} thumb={f.thumb} />}
              label={name}
              onClick={() => navigate(followPath(f))}
            />
          );
        })}
        <button
          className={`side-all ${route === '/library/following' ? 'active' : ''}`}
          onClick={() => navigate('/library/following')}
        >
          {follows.length > SIDE_ARTISTS ? `See all ${follows.length} artists` : 'Artists you follow'}
          <IconChevronRight size={13} />
        </button>
      </nav>
    </>
  );
}

function Sidebar({ route }: { route: string }) {
  const radioLive = useStore(playerStore, (s) => !!s.queue[s.index]?.extra?.live && s.playing);
  const { tracks, playlists } = useStore(libraryStore);
  const themeMode = useStore(settingsStore, (s) => s.themeMode);
  const dark = useMediaQuery('(prefers-color-scheme: dark)');
  const isDark = themeMode === 'dark' || (themeMode === 'system' && dark);

  const counts = useMemo(() => {
    const all = Object.values(tracks);
    return {
      songs: all.length,
      liked: all.filter((t) => t.liked).length,
      offline: all.filter((t) => t.offline).length,
    };
  }, [tracks]);
  const list = useMemo(() => Object.values(playlists).sort((a, b) => b.updatedAt - a.updatedAt), [playlists]);
  const missing = useMemo(() => list.reduce((n, p) => n + p.items.filter(isMissing).length, 0), [list, tracks]);

  const newPlaylist = async () => {
    const name = prompt('Playlist name');
    if (!name) return;
    const p = await createPlaylist(name);
    navigate(`/playlist/${p.id}`);
  };

  return (
    <aside className="sidebar" aria-label="Sidebar">
      <div className="brand">
        <img className="brand-icon" src={BRAND_ICON} alt="" draggable={false} />
        <span className="brand-name">tune</span>
      </div>

      <button className={`side-search ${route === '/search' ? 'active' : ''}`} title="Search (press /)" onClick={() => navigate('/search')}>
        <IconSearch size={15} />
        <span className="side-text">Search</span>
        <kbd>/</kbd>
      </button>

      <div className="side-scroll">
        <nav className="side-group" aria-label="Browse">
          <SideLink active={route === '/' || route === ''} icon={<IconHomeTab size={18} />} label="Home" onClick={() => navigate('/')} />
          <SideLink
            active={route === '/remix' || route === '/radio'}
            icon={<IconRadioTab size={18} />}
            label="Remix"
            live={radioLive}
            onClick={() => navigate('/remix')}
          />
          <SideLink active={route.startsWith('/import')} icon={<IconImportBold size={18} />} label="Import" onClick={() => navigate('/import')} />
        </nav>

        <SideArtists route={route} />

        <div className="side-heading">
          <span>Library</span>
        </div>
        <nav className="side-group" aria-label="Library">
          <SideLink
            active={route === '/library' || route === '/library/songs'}
            icon={<IconNote size={18} />}
            label="Songs"
            count={counts.songs}
            onClick={() => navigate('/library/songs')}
          />
          <SideLink active={route === '/library/liked'} icon={<IconHeartFill size={18} />} label="Liked" count={counts.liked} onClick={() => navigate('/library/liked')} />
          <SideLink
            active={route === '/library/offline'}
            icon={<IconDownloadBold size={18} />}
            label="Downloaded"
            count={counts.offline}
            onClick={() => navigate('/library/offline')}
          />
          {missing > 0 && (
            <SideLink active={route === '/missing'} icon={<IconCloudSlash size={18} />} label="Missing" count={missing} onClick={() => navigate('/missing')} />
          )}
        </nav>

        <div className="side-heading">
          <span>Playlists</span>
          <button className="side-add" aria-label="New playlist" title="New playlist" onClick={() => void newPlaylist()}>
            <IconPlus size={14} />
          </button>
        </div>
        <nav className="side-group" aria-label="Playlists">
          {list.map((p) => (
            <SideLink
              key={p.id}
              active={route === `/playlist/${p.id}`}
              icon={
                <span className="side-art">
                  <PlaylistCover playlist={p} size={24} />
                </span>
              }
              label={p.name}
              count={p.items.length}
              onClick={() => navigate(`/playlist/${p.id}`)}
            />
          ))}
          {!list.length && (
            <button className="side-empty" onClick={() => void newPlaylist()}>
              <IconPlus size={14} /> New playlist
            </button>
          )}
        </nav>
      </div>

      <div className="side-footer">
        <SideLink active={route === '/settings'} icon={<IconSettingBold size={18} />} label="Settings" onClick={() => navigate('/settings')} />
        <div className="side-footer-actions">
          <button
            className={`side-tool ${route === '/settings/eq' ? 'active' : ''}`}
            aria-label="Equalizer"
            title="Equalizer"
            onClick={() => navigate('/settings/eq')}
          >
            <IconEqBold size={16} />
          </button>
          <button
            className="side-tool"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Light mode' : 'Dark mode'}
            onClick={() => updateSettings({ themeMode: isDark ? 'light' : 'dark' })}
          >
            {isDark ? <IconSun size={16} /> : <IconMoonFill size={16} />}
          </button>
        </div>
      </div>
    </aside>
  );
}

/* ───────────────────────── app ───────────────────────── */

/** Blurred cover glow across the top of every page (Settings → Appearance). */
function Ambient() {
  const enabled = useStore(settingsStore, (s) => s.ambientArtwork);
  const track = useStore(playerStore, (s) => s.queue[s.index]);
  const art = useDisplayArtwork(enabled ? track : undefined);
  if (!enabled) return null;
  return (
    <div className="ambient" aria-hidden>
      <div className={`ambient-art ${art ? 'on' : ''}`} style={art ? { backgroundImage: `url("${art}")` } : undefined} />
    </div>
  );
}

/** "/" or Ctrl/⌘+K jumps to search from anywhere (except while typing). */
function useSearchShortcut() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.key === '/' && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        navigate('/search');
        setTimeout(() => document.querySelector<HTMLInputElement>('.search-box input')?.focus(), 60);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  const route = useRoute();
  const hasTrack = useStore(playerStore, (s) => s.index >= 0);
  useSearchShortcut();

  useEffect(() => {
    document.body.classList.toggle('has-player', hasTrack);
  }, [hasTrack]);

  return (
    <div className="app">
      <Ambient />
      <Sidebar route={route} />
      <main className="content">
        <Page route={route} />
      </main>
      <div className="bottom-dock">
        <MiniPlayer />
        <div className="tabbar-row">
          <LiquidSurface radius={999} className="lg-tabbar">
          <nav className="tabbar" aria-label="Tabs">
            {NAV.map(({ path, label, icon: Icon }) => {
              const active = isActive(path, route);
              return (
                <button key={path} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick={() => navigate(path)}>
                  <Icon size={22} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
          </LiquidSurface>
          <LiquidSurface radius={999} className="lg-search">
          <button
            className={`tab-search ${route === '/search' ? 'active' : ''}`}
            aria-label="Search"
            aria-current={route === '/search' ? 'page' : undefined}
            onClick={() => navigate('/search')}
          >
            <IconSearchTab size={22} />
          </button>
          </LiquidSurface>
        </div>
      </div>
      <RowArrows />
      <NowPlaying />
      <SheetHost />
      <Toasts />
    </div>
  );
}
