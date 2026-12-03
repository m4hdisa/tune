import { useEffect, useMemo, useState } from 'react';
import { kvGet, kvSet, recentHistory } from '../../lib/db';
import { createPlaylist, downloadTracks, isMissing, libraryStore, playableItems } from '../../lib/library';
import { searchScore } from '../../lib/match';
import { useStore } from '../../lib/store';
import type { Playlist, SearchEntity, Track } from '../../lib/types';
import { player, playerStore } from '../../player/player';
import { IconHeartFill, IconPause } from '../icons';
import { getSources } from '../../sources/registry';
import type { BrowseShelf } from '../../sources/types';
import { rankTracks } from '../../lib/rank';
import { expandQuery, hasPersian, isPersianContent } from '../../lib/persian';
import { finglishSpellings } from '../../lib/finglish';
import { settingsStore } from '../../lib/settings';
import { AddFilesButton, Cover, EmptyState, PageHeader, Segmented, TrackRow } from '../components';
import { readFollows, type YtFollow } from './Youtube';
import { useDebounced, useOnline } from '../hooks';
import {
  IconClose,
  IconCloud,
  IconDownload,
  IconImport,
  IconList,
  IconNote,
  IconOffline,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSettings,
  IconShuffle,
} from '../icons';
import { navigate } from '../router';

/* ───────────────────────── shared bits ───────────────────────── */

export function PlaylistCover({ playlist, size }: { playlist: Playlist; size: number | string }) {
  const tracks = useStore(libraryStore, (s) => s.tracks);
  if (playlist.coverUrl) return <Cover url={playlist.coverUrl} seed={playlist.name} size={size} radius={10} />;
  const arts = playlist.items
    .map((i) => (i.trackId ? tracks[i.trackId] : undefined))
    .filter((t): t is Track => !!t?.artworkKey)
    .slice(0, 4);
  if (arts.length < 4) return <Cover track={arts[0]} seed={playlist.name} size={size} radius={10} />;
  return (
    <div className="mosaic" style={{ width: size, height: size }}>
      {arts.map((t) => (
        <Cover key={t.id} track={t} size="100%" radius={0} />
      ))}
    </div>
  );
}

/** Figma "Top song this week" card: framed artwork, title, artist, play button on hover. */
function PlaylistCard({ p }: { p: Playlist }) {
  return (
    <button className="card" onClick={() => navigate(`/playlist/${p.id}`)}>
      <span className="card-img">
        <PlaylistCover playlist={p} size="100%" />
      </span>
      <span className="card-title" dir="auto">{p.name}</span>
      <span className="card-sub">{p.items.length} songs</span>
    </button>
  );
}

/** A non-track search hit: an artist channel or a YouTube playlist. */
function EntityCard({ e }: { e: SearchEntity }) {
  return (
    <button className="card" onClick={() => navigate(e.path)}>
      <span className="card-img">
        <Cover url={e.artwork} seed={e.title} size="100%" radius={e.kind === 'artist' ? 100 : 8} />
      </span>
      <span className="card-title" dir="auto">{e.title}</span>
      <span className="card-sub" dir="auto">{e.subtitle ?? (e.kind === 'artist' ? 'Artist' : 'Playlist')}</span>
    </button>
  );
}

function TrackCard({ t, onPlay }: { t: Track; onPlay: () => void }) {
  const current = useStore(playerStore, (s) => s.queue[s.index]?.id === t.id && s.playing);
  return (
    <button className={`card ${current ? 'current' : ''}`} onClick={onPlay}>
      <span className="card-img">
        <Cover track={t} size="100%" radius={8} />
        <span className="card-play" aria-hidden>
          {current ? <IconPause size={20} /> : <IconPlay size={20} />}
        </span>
      </span>
      <span className="card-title" dir="auto">{t.title}</span>
      <span className="card-sub" dir="auto">{t.artist}</span>
    </button>
  );
}

/** Figma "Trend Music" list: numbered rows with plays and duration. */
function TrendList({ title, tracks }: { title: string; tracks: Track[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? tracks : tracks.slice(0, 5);
  return (
    <section>
      <div className="section-row">
        <h2 className="section-title">{title}</h2>
        {tracks.length > 5 && (
          <button className="view-all" onClick={() => setAll((v) => !v)}>
            {all ? 'Show less' : 'View All'}
          </button>
        )}
      </div>
      <div className="trend-list">
        {shown.map((t, i) => (
          <TrackRow key={t.id} track={t} index={i} showIndex onPlay={() => player.playTracks(tracks, i, title)} />
        ))}
      </div>
    </section>
  );
}

function CardShelf({ title, tracks, onPlay }: { title: string; tracks: Track[]; onPlay: (i: number) => void }) {
  return (
    <section>
      <div className="section-row">
        <h2 className="section-title">{title}</h2>
      </div>
      <div className="h-scroll">
        {tracks.map((t, i) => (
          <TrackCard key={t.id} t={t} onPlay={() => onPlay(i)} />
        ))}
      </div>
    </section>
  );
}

function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="banner">
      <IconOffline size={18} /> You're offline. Downloaded and on-device music still plays.
    </div>
  );
}

/* ───────────────────────── discover ───────────────────────── */

interface Shelf extends BrowseShelf {
  sourceId: string;
}

let shelfCache: { at: number; key: string; shelves: Shelf[] } | null = null;

/**
 * Trending / popular shelves from every enabled music source (radio has its own page).
 * Stale-while-revalidate: the last shelves (kept in IndexedDB) show instantly, then each
 * source replaces its own shelves as soon as it answers, so one slow source never
 * holds up the page.
 */
const SHELF_KEY = 'discover:shelves:v2';
const isPersian = (sh: Shelf) => /persian/i.test(sh.title);
const order = (list: Shelf[]) => [...list].sort((x, y) => Number(isPersian(y)) - Number(isPersian(x)));

function Discover() {
  const sources = useStore(settingsStore, (s) => s.sources);
  const key = sources.filter((s) => s.enabled).map((s) => s.id).join(',');
  const fresh = shelfCache && shelfCache.key === key && Date.now() - shelfCache.at < 15 * 60_000;
  const [shelves, setShelves] = useState<Shelf[] | null>(shelfCache?.key === key ? shelfCache.shelves : null);

  useEffect(() => {
    if (fresh) return;
    let alive = true;
    let current: Shelf[] = shelfCache?.key === key ? shelfCache.shelves : [];
    const publish = (next: Shelf[]) => {
      current = order(next);
      shelfCache = { at: Date.now(), key, shelves: current };
      if (alive) setShelves(current);
    };
    void kvGet<{ key: string; shelves: Shelf[] }>(SHELF_KEY).then((saved) => {
      if (alive && saved?.key === key && !current.length) {
        current = saved.shelves;
        setShelves(saved.shelves);
      }
    });
    const browsable = getSources().filter((s) => s.browse && s.kind !== 'radio');
    let pending = browsable.length;
    if (!pending) publish([]);
    for (const src of browsable) {
      void src.browse!()
        .then((list) => publish([...current.filter((sh) => sh.sourceId !== src.id), ...list.filter((sh) => sh.tracks.length).map((sh) => ({ ...sh, sourceId: src.id }))]))
        .catch(() => current.length || publish(current))
        .finally(() => {
          if (--pending === 0) void kvSet(SHELF_KEY, { key, shelves: current });
        });
    }
    return () => {
      alive = false;
    };
  }, [key, fresh]);

  if (!shelves) {
    return (
      <section>
        <div className="skeleton-line title" />
        <div className="h-scroll">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="card skeleton" />
          ))}
        </div>
      </section>
    );
  }
  // Layout from the design: first shelf as cards, second as a numbered trend list, the rest as cards.
  return (
    <>
      {shelves.map((sh, k) =>
        k === 1 ? (
          <TrendList key={`${sh.sourceId}-${sh.title}`} title={sh.title} tracks={sh.tracks} />
        ) : (
          <CardShelf key={`${sh.sourceId}-${sh.title}`} title={sh.title} tracks={sh.tracks} onPlay={(i) => player.playTracks(sh.tracks, i, sh.title)} />
        ),
      )}
    </>
  );
}

/* ───────────────────────── home ───────────────────────── */

export function HomePage() {
  const [welcomeHidden, setWelcomeHidden] = useState(() => localStorage.getItem('tune:welcome-dismissed') === '1');
  const { tracks, playlists, loaded } = useStore(libraryStore);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const online = useOnline();

  useEffect(() => {
    void recentHistory(150).then((h) => setRecentIds([...new Set(h.map((x) => x.trackId))].slice(0, 12)));
  }, [tracks]);

  const all = useMemo(() => Object.values(tracks), [tracks]);
  const recent = recentIds.map((id) => tracks[id]).filter((t): t is Track => !!t && (online || t.offline));
  const added = useMemo(() => [...all].sort((a, b) => b.addedAt - a.addedAt).slice(0, 8), [all]);
  const lists = Object.values(playlists).sort((a, b) => b.updatedAt - a.updatedAt);
  const missing = lists.reduce((n, p) => n + p.items.filter(isMissing).length, 0);
  const offlineTracks = all.filter((t) => t.offline);

  if (!loaded) return null;

  return (
    <div className="page">
      <PageHeader
        title="Discover"
        actions={
          <>
            <button className="field-btn" aria-label="Settings" onClick={() => navigate('/settings')}>
              <IconSettings size={18} />
            </button>
            <button className="field-search" onClick={() => navigate('/search')}>
              <IconSearch size={18} />
              <span>Search artist or music</span>
            </button>
          </>
        }
      />
      <OfflineBanner />

      {!all.length && !lists.length ? (
        <>
          {!welcomeHidden && (
          <div className="welcome glass">
            <button
              className="icon-btn subtle welcome-close"
              aria-label="Dismiss"
              title="Dismiss"
              onClick={() => {
                localStorage.setItem('tune:welcome-dismissed', '1');
                setWelcomeHidden(true);
              }}
            >
              <IconClose size={18} />
            </button>
            <h2>Your music, everywhere. Even offline.</h2>
            <p className="dim">Play something from Discover below, add songs from this device, or import a playlist.</p>
            <div className="welcome-actions">
              <AddFilesButton className="btn primary" />
              <button className="btn" onClick={() => navigate('/import')}>
                <IconImport size={18} /> Import a playlist
              </button>
            </div>
          </div>
          )}
          {online && <Discover />}
        </>
      ) : (
        <>
          <div className="quick-grid">
            <button className="quick" onClick={() => player.shufflePlay(online ? all : offlineTracks, 'Shuffle all')}>
              <IconShuffle size={18} /> Shuffle all
            </button>
            <button className="quick" onClick={() => navigate('/library/liked')}>
              <IconHeartFill size={18} /> Liked
            </button>
            <button className="quick" onClick={() => navigate('/library/offline')}>
              <IconDownload size={18} /> Downloaded
              {offlineTracks.length > 0 && <span className="quick-count">{offlineTracks.length}</span>}
            </button>
            <button className="quick" onClick={() => navigate('/import')}>
              <IconImport size={18} /> Import
            </button>
          </div>

          {missing > 0 && (
            <button className="banner clickable" onClick={() => navigate('/missing')}>
              <IconCloud size={18} /> {missing} song{missing === 1 ? '' : 's'} in your playlists are missing from your sources
            </button>
          )}

          {recent.length > 0 && (
            <section>
              <h2 className="section-title">Jump back in</h2>
              <div className="h-scroll">
                {recent.map((t, i) => (
                  <TrackCard key={t.id} t={t} onPlay={() => player.playTracks(recent, i, 'Recently played')} />
                ))}
              </div>
            </section>
          )}

          {lists.length > 0 && (
            <section>
              <div className="section-row">
                <h2 className="section-title">Playlists</h2>
                <button className="link-btn" onClick={() => navigate('/library/playlists')}>
                  See all
                </button>
              </div>
              <div className="h-scroll">
                {lists.slice(0, 12).map((p) => (
                  <PlaylistCard key={p.id} p={p} />
                ))}
              </div>
            </section>
          )}

          {online && <Discover />}

          {added.length > 0 && (
            <section>
              <div className="section-row">
                <h2 className="section-title">Recently added</h2>
                <button className="link-btn" onClick={() => navigate('/library')}>
                  Library
                </button>
              </div>
              {added.map((t, i) => (
                <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(added, i, 'Recently added')} />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

/* ───────────────────────── search ───────────────────────── */

/** Loading placeholder shaped like the result rows. */
function SkeletonRows({ count = 6 }: { count?: number }) {
  return (
    <div aria-hidden>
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

const RECENT_KEY = 'evon:recent-searches';

export function SearchPage() {
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 350);
  const [found, setFound] = useState<Track[]>([]);
  const [entities, setEntities] = useState<SearchEntity[]>([]);
  const [pending, setPending] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const playlists = useStore(libraryStore, (s) => s.playlists);
  const libraryTracks = useStore(libraryStore, (s) => s.tracks);
  const [recent, setRecent] = useState<string[]>(() => JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'));
  const [follows, setFollows] = useState<YtFollow[]>(() => readFollows());
  const queries = useMemo(() => (query ? expandQuery(query) : []), [query]);
  const [latin, setLatin] = useState<string[]>([]);

  // artists followed from a channel page show up here as quick chips
  useEffect(() => setFollows(readFollows()), [query]);

  useEffect(() => {
    setFound([]);
    setEntities([]);
    setErrors([]);
    setShowAll(false);
    if (!queries.length) {
      setPending(0);
      return;
    }
    let alive = true;
    const sources = getSources().filter((s) => s.capabilities.search);
    // every source × every spelling (e.g. "googoosh" and «گوگوش»), results merged as they arrive
    const jobs = sources.flatMap((s) => queries.slice(0, 2).map((qq) => ({ s, qq })));
    setPending(jobs.length);
    for (const { s, qq } of jobs) {
      s.search(qq, 30)
        .then((tracks) => alive && setFound((prev) => [...prev, ...tracks]))
        .catch((err) => {
          console.warn(s.name, err);
          if (alive) setErrors((e) => (e.includes(s.name) ? e : [...e, s.name]));
        })
        .finally(() => alive && setPending((n) => n - 1));
    }
    // non-track hits (artist channels, YouTube playlists) — one request per source
    for (const s of sources) {
      if (!s.searchEntities) continue;
      setPending((n) => n + 1);
      s.searchEntities(queries[0], 8)
        .then((list) => alive && setEntities((prev) => [...prev, ...list]))
        .catch(() => undefined)
        .finally(() => alive && setPending((n) => n - 1));
    }
    // Persian typed in Persian script: uploads on Audius / Archive are titled in Finglish,
    // so search those sources again with the Latin spellings iTunes gives for the query.
    setLatin([]);
    if (hasPersian(query)) {
      setPending((n) => n + 1);
      void finglishSpellings(query)
        .then((list) => {
          if (!alive || !list.length) return;
          setLatin(list);
          const latinSources = sources.filter((s) => s.kind !== 'local' && s.kind !== 'radio');
          setPending((n) => n + latinSources.length * list.length);
          for (const s of latinSources)
            for (const qq of list)
              s.search(qq, 20)
                .then((tracks) => alive && setFound((prev) => [...prev, ...tracks]))
                .catch(() => undefined)
                .finally(() => alive && setPending((n) => n - 1));
        })
        .finally(() => alive && setPending((n) => n - 1));
    }
    return () => {
      alive = false;
    };
  }, [queries]);

  // Sources answer with whatever loosely matches their text index — measured
  // 2026-12-03: "how to tie a tie" filled Songs with a folk-recordings album
  // that merely contained the word "tie". Anything that shares no query word
  // (after all spelling variants) is dropped unless it's Persian content or
  // already in the library, so a non-music query shows nothing instead.
  const ranked = useMemo(() => {
    const all = rankTracks([...queries, ...latin], found, hasPersian(query));
    const spellings = [...queries, ...latin];
    return all.filter((t) => {
      if (spellings.some((s) => searchScore(s, t) > 0)) return true;
      return isPersianContent(t.title, t.artist, t.album) || t.sourceId === 'local' || !!libraryTracks[t.id];
    });
  }, [queries, latin, found, query, libraryTracks]);
  const songs = ranked.filter((t) => !t.extra?.live);
  const stations = ranked.filter((t) => t.extra?.live);
  const visibleSongs = showAll ? songs : songs.slice(0, 25);

  const remember = (term: string) => {
    const next = [term, ...recent.filter((r) => r !== term)].slice(0, 8);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  const matchingPlaylists = query
    ? Object.values(playlists).filter((p) => searchScore(query, { title: p.name, artist: '' }) > 0)
    : [];

  return (
    <div className="page">
      <PageHeader title="Search" />
      <div className="search-box">
        <IconSearch size={18} />
        <input
          autoFocus
          type="search"
          placeholder="Songs or artists, e.g. Googoosh, گوگوش"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && q.trim() && remember(q.trim())}
          enterKeyHint="search"
        />
      </div>

      {!query && recent.length > 0 && (
        <section>
          <div className="section-row">
            <h2 className="section-title">Recent searches</h2>
            <button
              className="link-btn"
              onClick={() => {
                setRecent([]);
                localStorage.removeItem(RECENT_KEY);
              }}
            >
              Clear
            </button>
          </div>
          <div className="chips">
            {recent.map((r) => (
              <button key={r} className="chip" onClick={() => setQ(r)}>
                {r}
              </button>
            ))}
          </div>
        </section>
      )}

      {!query && follows.length > 0 && (
        <section>
          <h2 className="section-title">Artists you follow</h2>
          <div className="chips">
            {follows.map((f) => (
              <button key={f.id} className="chip" onClick={() => navigate(`/yt/channel/${f.id}`)}>
                {f.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {!query && !recent.length && (
        <EmptyState icon={<IconSearch size={36} />} title="Search every source" text="Results come from your device and every music source enabled in Settings." />
      )}

      {matchingPlaylists.length > 0 && (
        <section>
          <h2 className="section-title">Playlists</h2>
          <div className="h-scroll">
            {matchingPlaylists.map((p) => (
              <PlaylistCard key={p.id} p={p} />
            ))}
          </div>
        </section>
      )}

      {entities.length > 0 && (
        <section>
          <h2 className="section-title">Artists &amp; playlists</h2>
          <div className="h-scroll">
            {entities.slice(0, 10).map((e) => (
              <EntityCard key={`${e.kind}:${e.path}`} e={e} />
            ))}
          </div>
        </section>
      )}

      {query && (
        <section>
          <h2 className="section-title">
            Songs
          </h2>
          {pending > 0 && !songs.length && <SkeletonRows />}
          {!pending && !songs.length && <EmptyState icon={<IconSearch size={32} />} title="No songs found" text="Try another spelling, or the artist name in Persian or English." />}
          {visibleSongs.map((t, i) => (
            <TrackRow
              key={t.id}
              track={t}
              onPlay={() => {
                remember(query);
                player.playTracks(songs, i, `Search: ${query}`);
              }}
            />
          ))}
          {songs.length > visibleSongs.length && (
            <button className="btn small" style={{ marginTop: 10 }} onClick={() => setShowAll(true)}>
              Show all {songs.length}
            </button>
          )}
        </section>
      )}

      {stations.length > 0 && (
        <section>
          <h2 className="section-title">Radio stations</h2>
          {stations.slice(0, 10).map((t, i) => (
            <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(stations, i, 'Radio')} />
          ))}
        </section>
      )}

      {errors.length > 0 && !pending && <div className="dim small">Couldn't reach: {errors.join(', ')}</div>}
    </div>
  );
}

/* ───────────────────────── library ───────────────────────── */

type Tab = 'songs' | 'liked' | 'offline' | 'playlists';
type Sort = 'recent' | 'title' | 'artist';

export function LibraryPage({ tab }: { tab: Tab }) {
  const { tracks, playlists } = useStore(libraryStore);
  const [sort, setSort] = useState<Sort>(() => (localStorage.getItem('evon:sort') as Sort) || 'recent');
  const [filter, setFilter] = useState('');

  const list = useMemo(() => {
    let l = Object.values(tracks);
    if (tab === 'liked') l = l.filter((t) => t.liked);
    if (tab === 'offline') l = l.filter((t) => t.offline);
    if (filter.trim()) l = l.filter((t) => searchScore(filter, t) > 0);
    const cmp: Record<Sort, (a: Track, b: Track) => number> = {
      recent: (a, b) => b.addedAt - a.addedAt,
      title: (a, b) => a.title.localeCompare(b.title),
      artist: (a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title),
    };
    return l.sort(cmp[sort]);
  }, [tracks, tab, sort, filter]);

  const lists = Object.values(playlists).sort((a, b) => b.updatedAt - a.updatedAt);
  const notOffline = list.filter((t) => !t.offline);
  const label = { songs: 'Library', liked: 'Liked songs', offline: 'Offline', playlists: 'Playlists' }[tab];

  return (
    <div className="page">
      <PageHeader title="Library" actions={<AddFilesButton className="btn small" label="Add files" />} />
      <Segmented<Tab>
        value={tab}
        onChange={(t) => navigate(t === 'songs' ? '/library' : `/library/${t}`)}
        options={[
          { value: 'songs', label: 'Songs' },
          { value: 'liked', label: 'Liked' },
          { value: 'offline', label: 'Offline' },
          { value: 'playlists', label: 'Playlists' },
        ]}
      />

      {tab === 'playlists' ? (
        <>
          <div className="toolbar">
            <button
              className="btn small"
              onClick={async () => {
                const name = prompt('Playlist name');
                if (!name) return;
                const p = await createPlaylist(name);
                navigate(`/playlist/${p.id}`);
              }}
            >
              <IconPlus size={16} /> New playlist
            </button>
            <button className="btn small" onClick={() => navigate('/import')}>
              <IconImport size={16} /> Import
            </button>
          </div>
          {!lists.length && <EmptyState icon={<IconList size={36} />} title="No playlists yet" text="Create one, or import from Spotify, YouTube or a CSV file." />}
          {lists.map((p) => {
            const playable = playableItems(p).length;
            return (
              <button key={p.id} className="list-row" onClick={() => navigate(`/playlist/${p.id}`)}>
                <PlaylistCover playlist={p} size={56} />
                <div className="track-text">
                  <div className="track-title" dir="auto">{p.name}</div>
                  <div className="track-sub">
                    {p.items.length} songs{playable < p.items.length ? ` · ${p.items.length - playable} missing` : ''}
                  </div>
                </div>
              </button>
            );
          })}
        </>
      ) : (
        <>
          <div className="toolbar">
            <button className="btn small primary" disabled={!list.length} onClick={() => player.playTracks(list, 0, label)}>
              <IconPlay size={14} /> Play
            </button>
            <button className="btn small" disabled={!list.length} onClick={() => player.shufflePlay(list, label)}>
              <IconShuffle size={14} /> Shuffle
            </button>
            {tab !== 'offline' && notOffline.length > 0 && (
              <button className="btn small" onClick={() => downloadTracks(notOffline)} title="Download for offline">
                <IconDownload size={14} /> {notOffline.length}
              </button>
            )}
            <div className="spacer" />
            <select className="select" value={sort} onChange={(e) => {
              setSort(e.target.value as Sort);
              localStorage.setItem('evon:sort', e.target.value);
            }} aria-label="Sort">
              <option value="recent">Recently added</option>
              <option value="title">Title</option>
              <option value="artist">Artist</option>
            </select>
          </div>
          {Object.keys(tracks).length > 8 && (
            <div className="search-box slim">
              <IconSearch size={16} />
              <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
          )}
          {!list.length && (
            <EmptyState
              icon={<IconNote size={36} />}
              title={tab === 'liked' ? 'No liked songs yet' : tab === 'offline' ? 'Nothing downloaded yet' : 'Your library is empty'}
              text={
                tab === 'liked'
                  ? 'Tap the heart on any song.'
                  : tab === 'offline'
                    ? 'Songs on this device and downloaded songs show up here and play without internet.'
                    : 'Add music files from this device, or play something from Search.'
              }
            >
              {tab === 'songs' && <AddFilesButton className="btn primary" />}
            </EmptyState>
          )}
          <div className="count dim small">{list.length ? `${list.length} songs` : ''}</div>
          {list.map((t, i) => (
            <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(list, i, label)} />
          ))}
        </>
      )}
    </div>
  );
}
