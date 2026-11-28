import { useEffect, useMemo, useState } from 'react';
import { kvGet, kvSet } from './lib/db';
import { createPlaylist, isMissing, libraryStore } from './lib/library';
import { settingsStore, updateSettings } from './lib/settings';
import { useStore } from './lib/store';
import type { Track } from './lib/types';
import { player, playerStore } from './player/player';
import { getSources } from './sources/registry';
import { Cover, SheetHost, Toasts } from './ui/components';
import { useArtwork, useMediaQuery } from './ui/hooks';
import { useLiquidGlass } from './ui/liquidGlass';
import {
  IconCloudSlash,
  IconDownloadBold,
  IconEqBold,
  IconHeartFill,
  IconHome,
  IconHomeBold,
  IconImport,
  IconImportBold,
  IconLibrary,
  IconMoonFill,
  IconNote,
  IconPlus,
  IconSearch,
  IconSettingBold,
  IconSettings,
  IconSun,
} from './ui/icons';
import { MiniPlayer, NowPlaying } from './ui/NowPlaying';
import { HomePage, LibraryPage, PlaylistCover, SearchPage } from './ui/pages/Browse';
import { ImportPage } from './ui/pages/Import';
import { MissingPage, PlaylistPage } from './ui/pages/Playlist';
import { EqualizerPage, SettingsPage } from './ui/pages/Settings';
import { match, navigate, useRoute } from './ui/router';

function Page({ route }: { route: string }) {
  let m: Record<string, string> | null;
  if (route === '/' || route === '') return <HomePage />;
  if (route === '/search') return <SearchPage />;
  if (route === '/library') return <LibraryPage tab="songs" />;
  if ((m = match('/library/:tab', route))) {
    const tab = m.tab as 'liked' | 'offline' | 'playlists';
    return <LibraryPage tab={['liked', 'offline', 'playlists'].includes(tab) ? tab : 'songs'} />;
  }
  if ((m = match('/playlist/:id', route))) return <PlaylistPage id={m.id} />;
  if (route.startsWith('/import')) return <ImportPage />;
  if (route === '/missing') return <MissingPage />;
  if (route === '/settings/eq') return <EqualizerPage />;
  if (route === '/settings') return <SettingsPage />;
  return <HomePage />;
}

/** Mobile tab bar */
const NAV = [
  { path: '/', label: 'Home', icon: IconHome },
  { path: '/search', label: 'Search', icon: IconSearch },
  { path: '/library', label: 'Library', icon: IconLibrary },
  { path: '/import', label: 'Import', icon: IconImport },
  { path: '/settings', label: 'Settings', icon: IconSettings },
];

const isActive = (path: string, route: string) =>
  path === '/' ? route === '/' : path === '/settings' ? route === '/settings' : route.startsWith(path);

/* ───────────────────────── sidebar (iPadOS Music style, floating glass) ───────────────────────── */

/** The Figma wordmark used as a mask, so it takes the text colour in light and dark mode. */
const LOGO_URL = `url("${import.meta.env.BASE_URL}brand/tune-logo.svg")`;
const LOGO_STYLE = { WebkitMaskImage: LOGO_URL, maskImage: LOGO_URL } as const;

function SideLink({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active?: boolean;
  icon: React.ReactNode;
  label: string;
  count?: number;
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
      {count !== undefined && count > 0 && <span className="side-count">{count}</span>}
    </button>
  );
}

/** Top Persian radio stations for the sidebar (cached so they show offline / instantly). */
let radioMemo: Track[] | null = null;
function usePersianRadio(limit = 6) {
  const [stations, setStations] = useState<Track[]>(radioMemo ?? []);
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!radioMemo) {
        const saved = await kvGet<Track[]>('sidebar:persian-radio');
        if (saved?.length && alive) setStations(saved.slice(0, limit));
      }
      const radio = getSources().find((s) => s.kind === 'radio');
      if (!radio?.browse || !navigator.onLine) return;
      const shelves = await radio.browse().catch(() => []);
      const persian = shelves.find((s) => /persian/i.test(s.title))?.tracks ?? [];
      if (!persian.length) return;
      radioMemo = persian;
      void kvSet('sidebar:persian-radio', persian);
      if (alive) setStations(persian.slice(0, limit));
    })();
    return () => {
      alive = false;
    };
  }, [limit]);
  return stations;
}

function Sidebar({ route }: { route: string }) {
  const stations = usePersianRadio();
  const playingId = useStore(playerStore, (s) => s.queue[s.index]?.id);
  const isPlaying = useStore(playerStore, (s) => s.playing);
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
        <span className="logo" role="img" aria-label="tune" style={LOGO_STYLE} />
      </div>

      <button className={`side-search ${route === '/search' ? 'active' : ''}`} title="Search (press /)" onClick={() => navigate('/search')}>
        <IconSearch size={16} />
        <span className="side-text">Search</span>
        <kbd>/</kbd>
      </button>

      <div className="side-scroll">
        <nav className="side-group" aria-label="Browse">
          <SideLink active={route === '/'} icon={<IconHomeBold size={18} />} label="Discover" onClick={() => navigate('/')} />
          <SideLink active={route.startsWith('/import')} icon={<IconImportBold size={18} />} label="Import" onClick={() => navigate('/import')} />
        </nav>

        <div className="side-heading">
          <span>Library</span>
        </div>
        <nav className="side-group" aria-label="Library">
          <SideLink active={route === '/library'} icon={<IconNote size={18} />} label="Songs" count={counts.songs} onClick={() => navigate('/library')} />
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

        {stations.length > 0 && (
          <>
            <div className="side-heading">
              <span>Persian radio</span>
            </div>
            <nav className="side-group" aria-label="Persian radio">
              {stations.map((st, i) => {
                const live = st.id === playingId;
                return (
                  <button
                    key={st.id}
                    className={`side-link ${live ? 'active' : ''}`}
                    title={st.title}
                    aria-current={live ? 'true' : undefined}
                    onClick={() => (live ? player.toggle() : player.playTracks(stations, i, 'Persian radio'))}
                  >
                    <span className="side-icon">
                      <span className="side-art">
                        <Cover track={st} size={24} radius={6} />
                      </span>
                    </span>
                    <span className="side-text" dir="auto">
                      {st.title.replace(/\s*\((?:https? stream|[^)]*stream)\)\s*/i, '')}
                    </span>
                    {live && <span className={`side-live ${isPlaying ? 'on' : ''}`} aria-label={isPlaying ? 'Playing' : 'Paused'} />}
                  </button>
                );
              })}
            </nav>
          </>
        )}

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

/** Soft, blurred copy of the current artwork behind everything: gives the glass something to refract. */
function Ambient() {
  const enabled = useStore(settingsStore, (s) => s.ambientArtwork);
  const track = useStore(playerStore, (s) => s.queue[s.index]);
  const art = useArtwork(enabled ? track : undefined);
  if (!enabled) return null;
  return <div className={`ambient ${art ? 'on' : ''}`} style={art ? { backgroundImage: `url("${art}")` } : undefined} aria-hidden />;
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
  const tabbarGlass = useLiquidGlass<HTMLElement>({ strength: 30, bezel: 18, frost: 6 });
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
        <nav className="tabbar" ref={tabbarGlass}>
          {NAV.map(({ path, label, icon: Icon }) => (
            <button key={path} className={isActive(path, route) ? 'active' : ''} onClick={() => navigate(path)}>
              <Icon size={24} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </div>
      <NowPlaying />
      <SheetHost />
      <Toasts />
    </div>
  );
}
