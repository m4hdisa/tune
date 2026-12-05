import { useEffect, useMemo, useState } from 'react';
import { kvGet, kvSet } from '../../lib/db';
import { searchesChanged, useHistory, useTaste } from '../../lib/tasteStore';
import { createPlaylist, downloadTracks, isMissing, libraryStore, playableItems } from '../../lib/library';
import { searchScore } from '../../lib/match';
import { useStore } from '../../lib/store';
import type { HistoryEntry, Playlist, SearchEntity, Track } from '../../lib/types';
import { player, playerStore } from '../../player/player';
import {
  IconBarbell,
  IconChevronRightBold,
  IconCoffee,
  IconGuitar,
  IconHeadphones,
  IconHeartFill,
  IconLightning,
  IconMicrophone,
  IconMore,
  IconNotes,
  IconPause,
  IconPiano,
  IconRadioTab,
  IconSparkle,
  IconVinyl,
  IconCloudSlash,
  IconUserBold,
} from '../icons';
import { getSources } from '../../sources/registry';
import { canGetWithoutCors } from '../../sources/nativeGet';
import type { BrowseShelf } from '../../sources/types';
import { rankTracks } from '../../lib/rank';
import { expandQuery, hasPersian, isPersianContent } from '../../lib/persian';
import { finglishSpellings } from '../../lib/finglish';
import { settingsStore } from '../../lib/settings';
import { AddFilesButton, Cover, EmptyState, openSheet, PageHeader, SectionHeader, TrackMenu, TrackRow } from '../components';
import { followName, followPath, useFollows } from '../../lib/follows';
import { useDebounced, useOnline } from '../hooks';
import { buildTaste, normArtist, primaryArtist, type Taste } from '../../lib/taste';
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
  IconShuffle,
} from '../icons';
import type { ComponentType } from 'react';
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
export function EntityCard({ e }: { e: SearchEntity }) {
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
          {current ? <IconPause size={16} /> : <IconPlay size={16} style={{ marginLeft: 2 }} />}
        </span>
      </span>
      <span className="card-title" dir="auto">{t.title}</span>
      <span className="card-sub" dir="auto">{t.artist}</span>
    </button>
  );
}

/** One cell of the Apple Music "Top Songs" grid: art, rank, title / artist, ⋯. */
function SongTile({ t, rank, sub, onPlay }: { t: Track; rank?: number; sub?: string; onPlay: () => void }) {
  const isCurrent = useStore(playerStore, (s) => s.queue[s.index]?.id === t.id);
  const playing = useStore(playerStore, (s) => s.playing);
  return (
    <div className={`song-tile ${isCurrent ? 'current' : ''}`}>
      <button className="song-tile-main" onClick={onPlay}>
        <span className="track-cover">
          <Cover track={t} size={48} radius={6} />
          {isCurrent && (
            <span className={`eq-bars ${playing ? 'playing' : ''}`} aria-hidden>
              <i />
              <i />
              <i />
            </span>
          )}
        </span>
        {rank !== undefined && <span className="song-rank">{rank}</span>}
        <span className="song-text">
          <span className="song-title" dir="auto">{t.title}</span>
          <span className="song-sub" dir="auto">{sub ?? t.artist}</span>
        </span>
      </button>
      <button className="icon-btn subtle" aria-label="More" onClick={() => openSheet(<TrackMenu track={t} />, t.title)}>
        <IconMore size={18} />
      </button>
    </div>
  );
}

/** Apple Music "Top Songs": four rows that scroll sideways in columns. */
export function SongGrid({
  title,
  tracks,
  ranked,
  subFor,
  onMore,
}: {
  title: string;
  tracks: Track[];
  ranked?: boolean;
  subFor?: (t: Track) => string;
  onMore?: () => void;
}) {
  const list = tracks.slice(0, 24);
  // four rows once there is enough to fill them; a short list spreads into columns instead of one lonely column
  const rows = Math.min(4, Math.max(1, Math.ceil(list.length / 3)));
  return (
    <section>
      <SectionHeader title={title} onMore={onMore} />
      <div className={`song-grid rows-${rows}`}>
        {list.map((t, i) => (
          <SongTile key={t.id} t={t} rank={ranked ? i + 1 : undefined} sub={subFor?.(t)} onPlay={() => player.playTracks(tracks, i, title)} />
        ))}
      </div>
    </section>
  );
}

export function CardShelf({ title, tracks, onPlay, onMore }: { title: string; tracks: Track[]; onPlay: (i: number) => void; onMore?: () => void }) {
  return (
    <section>
      <SectionHeader title={title} onMore={onMore} />
      <div className="h-scroll">
        {tracks.map((t, i) => (
          <TrackCard key={t.id} t={t} onPlay={() => onPlay(i)} />
        ))}
      </div>
    </section>
  );
}

/* ───────────────────────── replay (your listening, last 30 days) ───────────────────────── */

interface ArtistStat {
  name: string;
  minutes: number;
  plays: number;
  tracks: Track[];
}
interface Replay {
  minutes: number;
  artists: ArtistStat[];
  songs: { t: Track; plays: number }[];
}


function buildReplay(history: HistoryEntry[], tracks: Record<string, Track>): Replay {
  const since = Date.now() - 30 * 864e5;
  let seconds = 0;
  const songPlays = new Map<string, number>();
  const seen = new Map<string, Track>();
  const artists = new Map<string, { name: string; seconds: number; plays: number; trackPlays: Map<string, number> }>();
  for (const h of history) {
    if (h.playedAt < since) continue;
    const t = tracks[h.trackId] ?? h.track;
    if (!t || t.extra?.live) continue;
    seen.set(t.id, t);
    const d = t.duration ?? 0;
    seconds += d;
    songPlays.set(t.id, (songPlays.get(t.id) ?? 0) + 1);
    const name = primaryArtist(t.artist);
    if (!name) continue;
    const key = name.toLowerCase();
    const a = artists.get(key) ?? { name, seconds: 0, plays: 0, trackPlays: new Map() };
    a.seconds += d;
    a.plays += 1;
    a.trackPlays.set(t.id, (a.trackPlays.get(t.id) ?? 0) + 1);
    artists.set(key, a);
  }
  return {
    minutes: Math.round(seconds / 60),
    artists: [...artists.values()]
      .sort((x, y) => y.seconds - x.seconds || y.plays - x.plays)
      .map((a) => ({
        name: a.name,
        minutes: Math.max(1, Math.round(a.seconds / 60)),
        plays: a.plays,
        tracks: [...a.trackPlays.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => seen.get(id)!),
      })),
    songs: [...songPlays.entries()].sort((x, y) => y[1] - x[1]).map(([id, plays]) => ({ t: seen.get(id)!, plays })),
  };
}

/** Apple Music Replay card for a song: the cover fills it, the bottom blurs, title and plays sit on the blur. */
function SongStatCard({ t, plays, onPlay }: { t: Track; plays: number; onPlay: () => void }) {
  return (
    <button className="stat-card" onClick={onPlay} aria-label={`${t.title} by ${t.artist}, ${plays} plays`}>
      <Cover track={t} size="100%" radius={0} className="stat-img" />
      <span className="blur-veil" aria-hidden />
      <span className="stat-text" aria-hidden>
        <span className="stat-name" dir="auto">
          {t.title}
        </span>
        <span className="stat-meta" dir="auto">
          {t.artist} · {plays} play{plays === 1 ? '' : 's'}
        </span>
      </span>
    </button>
  );
}

const artistLookups = new Map<string, Promise<SearchEntity | null>>();
const normName = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/\s*-\s*topic$/, '').trim();

/** The artist's YouTube page and photo, looked up once and kept on the device. */
function findArtist(name: string): Promise<SearchEntity | null> {
  const key = normName(name);
  let p = artistLookups.get(key);
  if (!p) {
    p = (async () => {
      const saved = await kvGet<SearchEntity>(`artist:${key}`);
      if (saved) return saved;
      const src = getSources().find((x) => x.kind === 'youtube' && x.searchEntities);
      if (!src) return null;
      const list = await src.searchEntities!(name, 6).catch(() => [] as SearchEntity[]);
      const artists = list.filter((e) => e.kind === 'artist');
      const hit = artists.find((e) => normName(e.title) === key) ?? artists[0] ?? null;
      if (hit) void kvSet(`artist:${key}`, hit);
      else artistLookups.delete(key); // try again next time (offline, rate limited, …)
      return hit;
    })();
    artistLookups.set(key, p);
  }
  return p;
}

function useArtist(name: string) {
  const [found, setFound] = useState<SearchEntity | null>(null);
  useEffect(() => {
    if (!name) return;
    let alive = true;
    void findArtist(name).then((e) => alive && setFound(e));
    return () => {
      alive = false;
    };
  }, [name]);
  return found;
}

/** "Your Top Artists": opens the artist, or plays them when there is no page. */
function TopArtistTile({ a }: { a: ArtistStat }) {
  return <ArtistTile name={a.name} track={a.tracks[0]} meta={`${a.minutes.toLocaleString()} min`} onOpen={() => player.playTracks(a.tracks, 0, a.name)} />;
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
const SHELF_KEY = 'discover:shelves:v4';
const isPersian = (sh: Shelf) => /persian/i.test(sh.title);
/** Sources that say where a shelf goes are followed; the rest put Persian shelves first. */
const order = (list: Shelf[]) =>
  [...list].sort((x, y) => (x.order ?? 50) - (y.order ?? 50) || Number(isPersian(y)) - Number(isPersian(x)));

/**
 * A round artist photo with the name under it. Without a photo it finds one on
 * YouTube; when that fails too it shows their song cover, then a silhouette.
 */
function ArtistTile({
  name,
  path,
  artwork,
  track,
  meta,
  onOpen,
}: {
  name: string;
  path?: string;
  artwork?: string;
  track?: Track;
  meta?: string;
  onOpen?: () => void;
}) {
  const found = useArtist(artwork && path ? '' : name);
  const photo = artwork ?? found?.artwork;
  const target = path ?? found?.path;
  const songCover = track ? <Cover track={track} size="100%" radius={999} artist /> : undefined;
  return (
    <button className="artist-tile" onClick={() => (target ? navigate(target) : onOpen?.())}>
      <Cover url={photo} seed={name} size="100%" radius={999} artist fallback={songCover} />
      <span className="artist-name" dir="auto">
        {name}
      </span>
      {meta && <span className="artist-meta">{meta}</span>}
    </button>
  );
}

/** Round artist photos with the name under them (Apple Music "Popular Artists"). */
export function ArtistShelf({ title, entities, onMore }: { title: string; entities: SearchEntity[]; onMore?: () => void }) {
  return (
    <section>
      <SectionHeader title={title} onMore={onMore} />
      <div className="h-scroll artist-scroll">
        {entities.map((e) => (
          <ArtistTile key={e.path} name={e.title} path={e.path} artwork={e.artwork} />
        ))}
      </div>
    </section>
  );
}

interface MyArtist {
  name: string;
  /** Their YouTube page, when they are followed. */
  path?: string;
  following: boolean;
  liked: number;
  songs: number;
  /** One of their songs, for the cover fallback and for playing them. */
  track?: Track;
  tracks: Track[];
}

/** Artists this person follows, then the ones whose songs they like or keep in the library. */
function useMyArtists(): MyArtist[] {
  const tracks = useStore(libraryStore, (st) => st.tracks);
  const follows = useFollows();
  return useMemo(() => {
    const map = new Map<string, MyArtist>();
    for (const f of follows) {
      map.set(normArtist(f.name), { name: f.name.replace(/\s*-\s*Topic$/i, ''), path: followPath(f), following: true, liked: 0, songs: 0, tracks: [] });
    }
    for (const t of Object.values(tracks)) {
      const name = primaryArtist(t.artist);
      if (!name || /^unknown artist$/i.test(name)) continue;
      const key = normArtist(name);
      const a = map.get(key) ?? { name, following: false, liked: 0, songs: 0, tracks: [] };
      a.songs += 1;
      if (t.liked) a.liked += 1;
      a.tracks.push(t);
      if (!a.track || (t.liked && !a.track.liked)) a.track = t;
      map.set(key, a);
    }
    return [...map.values()]
      .filter((a) => a.following || a.liked > 0 || a.songs > 0)
      .sort((x, y) => Number(y.following) - Number(x.following) || y.liked - x.liked || y.songs - x.songs || x.name.localeCompare(y.name));
  }, [tracks, follows]);
}

const artistMeta = (a: MyArtist) =>
  a.following ? 'Following' : a.liked ? `${a.liked} liked` : `${a.songs} song${a.songs === 1 ? '' : 's'}`;

/** Home: quick way back to the artists they follow or like. */
function YourArtists() {
  const mine = useMyArtists();
  if (!mine.length) return null;
  return (
    <section>
      <SectionHeader title="Your Artists" onMore={() => navigate('/library/artists')} />
      <div className="h-scroll artist-scroll">
        {mine.slice(0, 16).map((a) => (
          <ArtistTile key={a.name} name={a.name} path={a.path} track={a.track} meta={artistMeta(a)} onOpen={() => player.playTracks(a.tracks, 0, a.name)} />
        ))}
      </div>
    </section>
  );
}

/** Library → Artists: everyone they follow or have songs by. */
/** Everyone they follow, newest first (the sidebar's "See all"). */
function FollowingArtists() {
  const follows = useFollows();
  return (
    <div className="page">
      <PageHeader title="Following" back />
      {!follows.length ? (
        <EmptyState icon={<IconUserBold size={36} />} title="Not following anyone yet" text="Tap Follow on an artist's page or in the player, and they show up here." />
      ) : (
        <div className="artist-grid">
          {follows.map((f) => {
            const name = followName(f.name);
            return <ArtistTile key={f.id} name={name} path={followPath(f)} artwork={f.thumb} meta="Following" />;
          })}
        </div>
      )}
    </div>
  );
}

function LibraryArtists() {
  const mine = useMyArtists();
  return (
    <div className="page">
      <PageHeader title="Artists" back />
      {!mine.length ? (
        <EmptyState icon={<IconUserBold size={36} />} title="No artists yet" text="Follow an artist on their page, or like their songs, and they show up here." />
      ) : (
        <div className="artist-grid">
          {mine.map((a) => (
            <ArtistTile key={a.name} name={a.name} path={a.path} track={a.track} meta={artistMeta(a)} onOpen={() => player.playTracks(a.tracks, 0, a.name)} />
          ))}
        </div>
      )}
    </div>
  );
}

const RECENT_KEY = 'evon:recent-searches';

/* ───────────────────────── loading placeholders ───────────────────────── */

type SkeletonKind = 'cards' | 'grid' | 'artists' | 'stat';

/** A grey, pulsing stand-in shaped like the shelf that is on its way. */
export function ShelfSkeleton({ kind = 'cards' }: { kind?: SkeletonKind }) {
  return (
    <section aria-hidden className="shelf-skeleton">
      <div className="skeleton-line title" />
      {kind === 'grid' ? (
        <div className="song-grid rows-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="skeleton-row" style={{ ['--i' as string]: i }}>
              <span className="skeleton-cover" />
              <span className="skeleton-text">
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className={`h-scroll ${kind === 'artists' ? 'artist-scroll' : kind === 'stat' ? 'stat-scroll' : ''}`}>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className={`skeleton-tile ${kind}`} style={{ ['--i' as string]: i }}>
              <span className="skeleton-art" />
              {kind !== 'stat' && <span className="skeleton-line" />}
              {kind === 'cards' && <span className="skeleton-line short" />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ───────────────────────── for you: built from what this person plays and searches ───────────────────────── */

interface ForYouData {
  signature: string;
  at: number;
  shelves: { title: string; kind: 'tracks' | 'artists' | 'playlists'; tracks?: Track[]; entities?: SearchEntity[] }[];
}

const FORYOU_KEY = 'foryou:v1';
let forYouCache: ForYouData | null = null;

/** Playlist searches that fit the taste: "Persian rap", "Persian pop hits", "hip hop hits", … */
function playlistQueries(taste: Taste): string[] {
  const g = taste.genres[0];
  const name: Record<string, string> = { hiphop: 'rap', pop: 'pop', rock: 'rock', electronic: 'remix', latin: 'latin', jazz: 'jazz', traditional: 'traditional', chill: 'chill' };
  const out: string[] = [];
  if (taste.persian >= 0.3) out.push(`Persian ${g ? name[g] : 'pop'} hits`);
  else if (g) out.push(`${g === 'hiphop' ? 'hip hop' : name[g]} hits`);
  if (taste.focus[0]) out.push(`${taste.focus[0].name} mix`);
  if (taste.focus[1]) out.push(`${taste.focus[1].name} mix`);
  return out;
}

async function buildForYou(taste: Taste): Promise<ForYouData> {
  const yt = getSources().find((x) => x.kind === 'youtube' && x.related);
  const shelves: ForYouData['shelves'] = [];
  if (!yt) return { signature: taste.signature, at: Date.now(), shelves };
  // right-now artists lead (a new artist they started playing today is the news), then favourites
  const seeds = taste.focus.slice(0, 4).filter((a) => a.tracks[0]);
  const mine = new Set([...taste.artists, ...taste.now].map((a) => normArtist(a.name)));
  const longTop = new Set(taste.artists.slice(0, 5).map((a) => normArtist(a.name)));
  const isNew = (name: string) => !longTop.has(normArtist(name)) && taste.now.some((n) => normArtist(n.name) === normArtist(name));

  const [radios, playlists, searched] = await Promise.all([
    Promise.all(seeds.map((a) => yt.related!(a.tracks[0]).catch(() => [] as Track[]))),
    Promise.all(playlistQueries(taste).map((q) => yt.searchEntities?.(q, 10).catch(() => [] as SearchEntity[]) ?? [])),
    taste.searches[0] ? yt.search(taste.searches[0], 20).catch(() => [] as Track[]) : Promise.resolve([] as Track[]),
  ]);

  // artists that keep coming up in the radios but are not already among their favourites
  const counts = new Map<string, { name: string; n: number }>();
  for (const t of radios.flat()) {
    const name = primaryArtist(t.artist);
    const key = normArtist(name);
    if (!name || mine.has(key)) continue;
    counts.set(key, { name, n: (counts.get(key)?.n ?? 0) + 1 });
  }
  const newArtists = (
    await Promise.all(
      [...counts.values()]
        .sort((a, b) => b.n - a.n)
        .slice(0, 12)
        .map((a) => findArtist(a.name)),
    )
  ).filter((e): e is SearchEntity => !!e && !mine.has(normArtist(e.title)));

  const playlistList = [...new Map(playlists.flat().filter((e) => e.kind === 'playlist').map((e) => [e.path, e])).values()].slice(0, 14);

  seeds.forEach((a, i) => {
    const tracks = radios[i].slice(0, 20);
    if (tracks.length >= 4) {
      shelves.push({ title: isNew(a.name) ? `Because you've been playing ${a.name}` : `Because you listen to ${a.name}`, kind: 'tracks', tracks });
    }
    if (i === 0 && newArtists.length >= 3) shelves.push({ title: 'Artists You Might Like', kind: 'artists', entities: newArtists });
    if (i === 0 && playlistList.length >= 3) shelves.push({ title: 'Playlists For You', kind: 'playlists', entities: playlistList });
    if (i === 0 && searched.length >= 4) shelves.push({ title: `Because you searched “${taste.searches[0]}”`, kind: 'tracks', tracks: searched });
  });
  if (!seeds.length && searched.length >= 4) shelves.push({ title: `Because you searched “${taste.searches[0]}”`, kind: 'tracks', tracks: searched });
  return { signature: taste.signature, at: Date.now(), shelves };
}

/** "For You": radios from their favourite artists, new artists, playlists and their last search. */
const FORYOU_TTL = 2 * 3600_000;
/** A new taste rebuilds the shelves, but not more often than this (a few songs in a row should not refetch each time). */
const FORYOU_MIN_GAP = 2 * 60_000;
let forYouBuilding: Promise<ForYouData> | null = null;

function ForYou({ taste }: { taste: Taste }) {
  // the last shelves show at once, even when made for an older taste; new ones replace them when ready
  const [data, setData] = useState<ForYouData | null>(forYouCache);

  useEffect(() => {
    if (taste.empty) return;
    let alive = true;
    let wait = 0;
    const run = async () => {
      let current = forYouCache;
      if (!current) {
        current = (await kvGet<ForYouData>(FORYOU_KEY)) ?? null;
        if (current) {
          forYouCache = current;
          if (alive) setData(current);
        }
      }
      const age = current ? Date.now() - current.at : Infinity;
      const sameTaste = current?.signature === taste.signature;
      if (sameTaste && age < FORYOU_TTL) return;
      if (!sameTaste && age < FORYOU_MIN_GAP) {
        // changed a moment ago: try again when the gap is over, with whatever the taste is then
        wait = window.setTimeout(() => alive && void run(), FORYOU_MIN_GAP - age + 500);
        return;
      }
      forYouBuilding ??= buildForYou(taste).finally(() => (forYouBuilding = null));
      const next = await forYouBuilding;
      if (!next.shelves.length && current?.shelves.length) return;
      forYouCache = next;
      void kvSet(FORYOU_KEY, next);
      if (alive) setData(next);
    };
    void run();
    return () => {
      alive = false;
      clearTimeout(wait);
    };
  }, [taste.signature]);

  if (taste.empty) return null;
  if (!data) {
    return (
      <>
        <ShelfSkeleton kind="cards" />
        <ShelfSkeleton kind="artists" />
        <ShelfSkeleton kind="cards" />
      </>
    );
  }
  return (
    <>
      {data.shelves.map((sh) =>
        sh.kind === 'artists' ? (
          <ArtistShelf key={sh.title} title={sh.title} entities={sh.entities ?? []} />
        ) : sh.kind === 'playlists' ? (
          <section key={sh.title}>
            <SectionHeader title={sh.title} />
            <div className="h-scroll">
              {(sh.entities ?? []).map((e) => (
                <EntityCard key={e.path} e={e} />
              ))}
            </div>
          </section>
        ) : (
          <CardShelf key={sh.title} title={sh.title} tracks={sh.tracks ?? []} onPlay={(i) => player.playTracks(sh.tracks ?? [], i, sh.title)} />
        ),
      )}
    </>
  );
}

/** Charts the listener cares about first: Persian when they mostly play Persian, then their genres. */
function tasteOrder(shelves: Shelf[], taste?: Taste): Shelf[] {
  if (!taste || taste.empty) return shelves;
  const score = (sh: Shelf) => {
    const topics = sh.topics ?? [];
    let s = sh.order ?? 50;
    if (topics.includes('persian')) s += taste.persian >= 0.3 ? -12 * taste.persian : taste.persian < 0.05 ? 6 : 0;
    const g = taste.genres.findIndex((x) => topics.includes(x));
    if (g >= 0) s -= 8 - g * 2;
    if (topics.includes('persian') && topics.includes('hiphop') && taste.persian >= 0.3 && taste.genres.includes('hiphop')) s -= 6;
    return s;
  };
  return [...shelves].sort((a, b) => score(a) - score(b));
}

function Discover({ taste }: { taste?: Taste }) {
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
    // Home is "what is popular right now": only sources that publish charts (YouTube) feed it
    const browsable = getSources().filter((s) => s.browse && s.kind === 'youtube');
    let pending = browsable.length;
    if (!pending) publish([]);
    let gotAny = false;
    for (const src of browsable) {
      void src.browse!()
        .then((list) => {
          const fresh = list.filter((sh) => sh.tracks.length || sh.entities?.length).map((sh) => ({ ...sh, sourceId: src.id }));
          // YouTube answering with nothing (a moment of "not a bot?", a dropped connection) must not wipe
          // what was there: an empty Home used to be kept for 15 minutes and saved, so YouTube looked
          // switched off until it was toggled in Settings
          if (!fresh.length) return current.length || setShelves((s) => s ?? []);
          gotAny = true;
          publish([...current.filter((sh) => sh.sourceId !== src.id), ...fresh]);
        })
        .catch(() => current.length || setShelves((s) => s ?? []))
        .finally(() => {
          if (--pending === 0 && gotAny) void kvSet(SHELF_KEY, { key, shelves: current });
        });
    }
    return () => {
      alive = false;
    };
  }, [key, fresh]);

  const ordered = useMemo(() => (shelves ? tasteOrder(shelves, taste) : null), [shelves, taste?.signature]);
  if (!ordered) {
    return (
      <>
        <ShelfSkeleton kind="grid" />
        <ShelfSkeleton kind="cards" />
        <ShelfSkeleton kind="artists" />
        <ShelfSkeleton kind="cards" />
      </>
    );
  }
  return (
    <>
      {ordered.map((sh) =>
        sh.style === 'artists' ? (
          <ArtistShelf key={`${sh.sourceId}-${sh.title}`} title={sh.title} entities={sh.entities ?? []} />
        ) : sh.style === 'ranked' ? (
          <SongGrid key={`${sh.sourceId}-${sh.title}`} title={sh.title} tracks={sh.tracks} ranked />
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
  // live: a song played anywhere in the app shows up here (and in the taste) without a reload
  const history = useHistory();
  const liveTaste = useTaste();
  const online = useOnline();

  const all = useMemo(() => Object.values(tracks), [tracks]);
  const recentAll = useMemo(() => {
    const out = new Map<string, Track>();
    for (const h of history ?? []) {
      const t = tracks[h.trackId] ?? h.track;
      if (t && !out.has(t.id)) out.set(t.id, t);
      if (out.size >= 12) break;
    }
    return [...out.values()];
  }, [history, tracks]);
  const replay = useMemo(() => buildReplay(history ?? [], tracks), [history, tracks]);
  const taste = useMemo(() => liveTaste ?? buildTaste([], tracks, []), [liveTaste, tracks]);
  const topSongs = replay.songs.slice(0, 24);
  const recent = recentAll.filter((t) => online || t.offline);
  const added = useMemo(() => [...all].sort((a, b) => b.addedAt - a.addedAt).slice(0, 16), [all]);
  const lists = Object.values(playlists).sort((a, b) => b.updatedAt - a.updatedAt);
  const missing = lists.reduce((n, p) => n + p.items.filter(isMissing).length, 0);
  const offlineTracks = all.filter((t) => t.offline);

  if (!loaded) return null;

  const listening = !history ? (
    <>
      <div className="skeleton-line title" aria-hidden />
      <ShelfSkeleton kind="stat" />
      <ShelfSkeleton kind="artists" />
    </>
  ) : (
    <>
      {replay.artists.length >= 2 && (
      <section className="replay">
        <p className="replay-headline">
          You listened for <b>{replay.minutes.toLocaleString()} minutes</b> in the last 30 days.
        </p>
        {topSongs.length >= 2 && (
          <>
            <SectionHeader title="Your Top Songs" />
            <div className="h-scroll stat-scroll">
              {topSongs.slice(0, 12).map((x, i) => (
                <SongStatCard
                  key={x.t.id}
                  t={x.t}
                  plays={x.plays}
                  onPlay={() => player.playTracks(topSongs.map((y) => y.t), i, 'Your top songs')}
                />
              ))}
            </div>
          </>
        )}
      </section>
    )}

    {replay.artists.length >= 2 && (
      <section>
        <SectionHeader title="Your Top Artists" />
        <div className="h-scroll artist-scroll">
          {replay.artists.slice(0, 12).map((a) => (
            <TopArtistTile key={a.name} a={a} />
          ))}
        </div>
      </section>
    )}
    </>
  );

  return (
    <div className="page">
      <PageHeader
        title="Home"
        actions={
          <button className="avatar-btn" aria-label="Settings" title="Settings" onClick={() => navigate('/settings')}>
            <IconUserBold size={18} />
          </button>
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
          {listening}
          <YourArtists />
          {online && history && <ForYou taste={taste} />}
          {recent.length > 0 && (
            <CardShelf title="Recently Played" tracks={recent} onPlay={(i) => player.playTracks(recent, i, 'Recently played')} />
          )}
          {online && <Discover taste={taste} />}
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

          {listening}

          <YourArtists />

          {online && history && <ForYou taste={taste} />}

          {recent.length > 0 && (
            <CardShelf title="Recently Played" tracks={recent} onPlay={(i) => player.playTracks(recent, i, 'Recently played')} />
          )}

          {lists.length > 0 && (
            <section>
              <SectionHeader title="Your Playlists" onMore={() => navigate('/library/playlists')} />
              <div className="h-scroll">
                {lists.slice(0, 12).map((p) => (
                  <PlaylistCard key={p.id} p={p} />
                ))}
              </div>
            </section>
          )}

          {online && <Discover taste={taste} />}

          {added.length > 0 && <SongGrid title="Recently Added" tracks={added} onMore={() => navigate('/library/songs')} />}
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


type Category = { label: string; q?: string; path?: string; icon: ComponentType<{ size?: number }>; from: string; to: string };

/** Apple Music "Browse Categories": each tile runs a search (or opens Radio). */
const CATEGORIES: Category[] = [
  { label: 'Persian Pop', q: 'پاپ ایرانی', icon: IconMicrophone, from: '#e0245e', to: '#8c1240' },
  { label: 'Pop', q: 'pop hits', icon: IconSparkle, from: '#c13ad6', to: '#6b1fa3' },
  { label: 'Hip-Hop', q: 'hip hop', icon: IconHeadphones, from: '#f08a24', to: '#a2470d' },
  { label: 'Persian Rap', q: 'رپ فارسی', icon: IconMicrophone, from: '#4b5563', to: '#1f2937' },
  { label: 'Rock', q: 'rock', icon: IconGuitar, from: '#b42318', to: '#5c120c' },
  { label: 'Electronic', q: 'electronic', icon: IconLightning, from: '#2f6bff', to: '#1a3a99' },
  { label: 'Chill', q: 'lofi chill', icon: IconCoffee, from: '#2a9d8f', to: '#145049' },
  { label: 'Jazz', q: 'jazz', icon: IconVinyl, from: '#8a6d3b', to: '#4a3a1f' },
  { label: 'Classical', q: 'classical', icon: IconPiano, from: '#7c6fd6', to: '#3e3580' },
  { label: 'Traditional Persian', q: 'موسیقی سنتی', icon: IconNotes, from: '#7a8f2a', to: '#3d4815' },
  { label: 'Workout', q: 'workout', icon: IconBarbell, from: '#e5484d', to: '#7d1d20' },
  { label: 'Remix', path: '/remix', icon: IconRadioTab, from: '#5b6b7f', to: '#2b3440' },
];

/** The tile's picture (made with Higgsfield), in public/categories, named after the label. */
const categoryImage = (c: Category) => `${import.meta.env.BASE_URL}categories/${c.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`;

function CategoryTile({ c, onPick }: { c: Category; onPick: (q: string) => void }) {
  const Icon = c.icon;
  // until the picture is there (or if it fails) the tile keeps its gradient and icon
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      className={`category ${shown ? 'has-image' : ''}`}
      style={{ ['--from' as string]: c.from, ['--to' as string]: c.to }}
      onClick={() => (c.path ? navigate(c.path) : c.q && onPick(c.q))}
    >
      {!failed && (
        <img className="category-image" src={categoryImage(c)} alt="" loading="lazy" decoding="async" onLoad={() => setShown(true)} onError={() => setFailed(true)} />
      )}
      <span className="category-label">{c.label}</span>
      {!shown && (
        <span className="category-art" aria-hidden>
          <Icon size={34} />
        </span>
      )}
    </button>
  );
}

export function SearchPage() {
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 350);
  const [found, setFound] = useState<Track[]>([]);
  const [entities, setEntities] = useState<SearchEntity[]>([]);
  const [pending, setPending] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  // SoundCloud sends no CORS headers: in a browser it can find nothing (the apps fetch it natively)
  const searchSources = getSources().filter((x) => x.capabilities.search);
  const soundCloudInBrowser = !canGetWithoutCors() && searchSources.some((x) => x.kind === 'soundcloud');
  const webOnlySoundCloud = soundCloudInBrowser && searchSources.every((x) => x.kind === 'soundcloud');
  const [showAll, setShowAll] = useState(false);
  const playlists = useStore(libraryStore, (s) => s.playlists);
  const libraryTracks = useStore(libraryStore, (s) => s.tracks);
  const [recent, setRecent] = useState<string[]>(() => JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'));
  const follows = useFollows();
  const queries = useMemo(() => (query ? expandQuery(query) : []), [query]);
  const [latin, setLatin] = useState<string[]>([]);

  // artists followed from a channel page show up here as quick chips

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
    searchesChanged();
  };

  const matchingPlaylists = query
    ? Object.values(playlists).filter((p) => searchScore(query, { title: p.name, artist: '' }) > 0)
    : [];

  return (
    <div className="page">
      <PageHeader title="Search" />
      <div className="search-box">
        <IconSearch size={17} />
        <input
          autoFocus
          type="search"
          placeholder="Artists, songs, e.g. Googoosh, گوگوش"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && q.trim() && remember(q.trim())}
          enterKeyHint="search"
        />
      </div>

      {!query && recent.length > 0 && (
        <section>
          <SectionHeader
            title="Recently Searched"
            moreLabel="Clear"
            onMore={() => {
              setRecent([]);
              localStorage.removeItem(RECENT_KEY);
            }}
          />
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
              <button key={f.id} className="chip" onClick={() => navigate(followPath(f))}>
                {followName(f.name)}
              </button>
            ))}
          </div>
        </section>
      )}

      {!query && (
        <section>
          <SectionHeader title="Browse Categories" />
          <div className="category-grid">
            {CATEGORIES.map((c) => (
              <CategoryTile key={c.label} c={c} onPick={setQ} />
            ))}
          </div>
        </section>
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
          <h2 className="section-title">Songs</h2>
          {pending > 0 && !songs.length && <SkeletonRows />}
          {!pending && !songs.length && (
            <EmptyState
              icon={<IconSearch size={32} />}
              title="No songs found"
              text={
                webOnlySoundCloud
                  ? 'SoundCloud only works in the tune app for Windows and Android: a browser page is not allowed to read it. Turn YouTube back on in Settings, or use the app.'
                  : 'Try another spelling, or the artist name in Persian or English.'
              }
            />
          )}
          <div className="tracklist">
            {visibleSongs.map((t) => (
              <TrackRow
                key={t.id}
                track={t}
                onPlay={() => {
                  remember(query);
                  // just this song: Up next fills with songs like it (the player's radio), not with the
                  // rest of the results, which are mostly other uploads of the same song
                  player.playTracks([t], 0, `Search: ${query}`);
                }}
              />
            ))}
          </div>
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
          <div className="tracklist">
            {stations.slice(0, 10).map((t, i) => (
              <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(stations, i, 'Radio')} />
            ))}
          </div>
        </section>
      )}

      {errors.length > 0 && !pending && <div className="dim small">Couldn't reach: {errors.join(', ')}</div>}
      {query && soundCloudInBrowser && !webOnlySoundCloud && !pending && <div className="dim small">SoundCloud results show in the tune app for Windows and Android, not in the browser.</div>}
    </div>
  );
}

/* ───────────────────────── library ───────────────────────── */

type Tab = 'home' | 'songs' | 'liked' | 'offline' | 'playlists' | 'artists' | 'following';
type Sort = 'recent' | 'title' | 'artist';

const newPlaylist = async () => {
  const name = prompt('Playlist name');
  if (!name) return;
  const p = await createPlaylist(name);
  navigate(`/playlist/${p.id}`);
};

/** iOS Music Library: a list of red-glyph rows with counts and chevrons. */
function LibraryNavRow({ icon, label, count, onClick }: { icon: React.ReactNode; label: string; count?: number; onClick: () => void }) {
  return (
    <button className="nav-row" onClick={onClick}>
      <span className="nav-row-icon">{icon}</span>
      <span className="nav-row-label">{label}</span>
      {count !== undefined && <span className="nav-row-count">{count}</span>}
      <IconChevronRightBold size={14} className="nav-row-chevron" />
    </button>
  );
}

function LibraryHome() {
  const { tracks, playlists } = useStore(libraryStore);
  const all = useMemo(() => Object.values(tracks), [tracks]);
  const lists = Object.values(playlists);
  const missing = lists.reduce((n, p) => n + p.items.filter(isMissing).length, 0);
  const added = useMemo(() => [...all].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12), [all]);
  return (
    <div className="page">
      <PageHeader
        title="Library"
        actions={
          <>
            <AddFilesButton className="round-btn" label="" />
            <button className="avatar-btn" aria-label="Settings" title="Settings" onClick={() => navigate('/settings')}>
              <IconUserBold size={18} />
            </button>
          </>
        }
      />
      <nav className="nav-list" aria-label="Library">
        <LibraryNavRow icon={<IconList size={22} />} label="Playlists" count={lists.length} onClick={() => navigate('/library/playlists')} />
        <LibraryNavRow icon={<IconMicrophone size={22} />} label="Artists" onClick={() => navigate('/library/artists')} />
        <LibraryNavRow icon={<IconNote size={22} />} label="Songs" count={all.length} onClick={() => navigate('/library/songs')} />
        <LibraryNavRow icon={<IconHeartFill size={22} />} label="Liked Songs" count={all.filter((t) => t.liked).length} onClick={() => navigate('/library/liked')} />
        <LibraryNavRow icon={<IconDownload size={22} />} label="Downloaded" count={all.filter((t) => t.offline).length} onClick={() => navigate('/library/offline')} />
        {missing > 0 && <LibraryNavRow icon={<IconCloudSlash size={22} />} label="Missing" count={missing} onClick={() => navigate('/missing')} />}
        <LibraryNavRow icon={<IconImport size={22} />} label="Import a Playlist" onClick={() => navigate('/import')} />
      </nav>

      {added.length > 0 ? (
        <section>
          <SectionHeader title="Recently Added" onMore={() => navigate('/library/songs')} />
          <div className="card-grid">
            {added.map((t, i) => (
              <TrackCard key={t.id} t={t} onPlay={() => player.playTracks(added, i, 'Recently added')} />
            ))}
          </div>
        </section>
      ) : (
        <EmptyState icon={<IconNote size={36} />} title="Your library is empty" text="Add music files from this device, or play something from Search.">
          <AddFilesButton className="btn primary" />
        </EmptyState>
      )}
    </div>
  );
}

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

  if (tab === 'home') return <LibraryHome />;
  if (tab === 'artists') return <LibraryArtists />;
  if (tab === 'following') return <FollowingArtists />;

  const lists = Object.values(playlists).sort((a, b) => b.updatedAt - a.updatedAt);
  const notOffline = list.filter((t) => !t.offline);
  const label = { songs: 'Songs', liked: 'Liked Songs', offline: 'Downloaded', playlists: 'Playlists', artists: 'Artists' }[tab];

  if (tab === 'playlists') {
    return (
      <div className="page">
        <PageHeader
          title="Playlists"
          back
          actions={
            <button className="round-btn" aria-label="New playlist" title="New playlist" onClick={() => void newPlaylist()}>
              <IconPlus size={18} />
            </button>
          }
        />
        <div className="nav-list">
          <button className="nav-row" onClick={() => void newPlaylist()}>
            <span className="nav-row-icon tile">
              <IconPlus size={22} />
            </span>
            <span className="nav-row-label accent">New Playlist…</span>
          </button>
          <button className="nav-row" onClick={() => navigate('/import')}>
            <span className="nav-row-icon tile">
              <IconImport size={22} />
            </span>
            <span className="nav-row-label accent">Import from Spotify, YouTube or a file…</span>
          </button>
        </div>
        {!lists.length && <EmptyState icon={<IconList size={36} />} title="No playlists yet" text="Create one, or import from Spotify, YouTube or a CSV file." />}
        <div className="card-grid">
          {lists.map((p) => {
            const playable = playableItems(p).length;
            return (
              <button key={p.id} className="card" onClick={() => navigate(`/playlist/${p.id}`)}>
                <span className="card-img">
                  <PlaylistCover playlist={p} size="100%" />
                </span>
                <span className="card-title" dir="auto">{p.name}</span>
                <span className="card-sub">
                  {p.items.length} songs{playable < p.items.length ? ` · ${p.items.length - playable} missing` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title={label} back />
      <div className="list-actions">
        <button className="hero-pill primary" disabled={!list.length} onClick={() => player.playTracks(list, 0, label)}>
          <IconPlay size={16} /> Play
        </button>
        <button className="hero-pill" disabled={!list.length} onClick={() => player.shufflePlay(list, label)}>
          <IconShuffle size={16} /> Shuffle
        </button>
      </div>
      <div className="toolbar">
        {Object.keys(tracks).length > 8 && (
          <div className="search-box slim">
            <IconSearch size={15} />
            <input placeholder={`Filter ${label}`} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        )}
        <div className="spacer" />
        {tab !== 'offline' && notOffline.length > 0 && (
          <button className="btn small" onClick={() => downloadTracks(notOffline)} title="Download for offline">
            <IconDownload size={14} /> Download {notOffline.length}
          </button>
        )}
        <select
          className="select"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as Sort);
            localStorage.setItem('evon:sort', e.target.value);
          }}
          aria-label="Sort"
        >
          <option value="recent">Recently Added</option>
          <option value="title">Title</option>
          <option value="artist">Artist</option>
        </select>
      </div>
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
      {list.length > 0 && <div className="count">{list.length} songs</div>}
      <div className="tracklist">
        {list.map((t, i) => (
          <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(list, i, label)} />
        ))}
      </div>
    </div>
  );
}
