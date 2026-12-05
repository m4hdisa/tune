import { useEffect, useState } from 'react';
import { fetchYtChannel, fetchYtPlaylist, type YtArtistShelf, type YtListing } from '../../sources/youtube';
import { player } from '../../player/player';
import { CollectionHero, CollectionSkeleton, Cover, EmptyState, PageHeader, SectionHeader, TrackRow } from '../components';
import { ArtistShelf, CardShelf, EntityCard, SongGrid } from './Browse';
import { navigate } from '../router';
import { libraryStore, saveYoutubePlaylist } from '../../lib/library';
import { useStore } from '../../lib/store';
import { errorText, toast } from '../../lib/toast';
import { formatTotal } from '../hooks';
import { IconCheck, IconClose, IconPlus, IconRefresh, IconSearch } from '../icons';

/**
 * YouTube playlist and channel pages. Both read straight from InnerTube
 * through the YouTube source (no server of ours) and play the tracks like any
 * other cloud source: they stay out of the library until you save them.
 */

import { refreshFollow, toggleFollow, useIsFollowing } from '../../lib/follows';
import { findScArtist, soundcloudAvailable } from '../../sources/soundcloud';
import type { SearchEntity } from '../../lib/types';

/** The same artist's SoundCloud page, when they have one under the same name (Windows and Android app). */
function OnSoundCloud({ name }: { name: string }) {
  const [found, setFound] = useState<SearchEntity | null>(null);
  useEffect(() => {
    let alive = true;
    setFound(null);
    if (soundcloudAvailable()) void findScArtist(name).then((e) => alive && setFound(e)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [name]);
  return found ? <ArtistShelf title="On SoundCloud" entities={[found]} /> : null;
}
export { isFollowing, readFollows, toggleFollow, type YtFollow } from '../../lib/follows';

/**
 * Explanations for errors that are not network problems — the page loaded
 * fine, YouTube just has nothing playable in it (measured: playlists whose
 * every video is region-blocked say "unavailable videos are hidden").
 */
const EMPTY_TEXT: Record<string, string> = {
  'Nothing to play here.': 'YouTube says every video here is unavailable — blocked, removed, or not playable from your region.',
};

function useYtListing(kind: 'playlist' | 'channel', id: string, retry: number) {
  // kept with the id it was loaded for: right after moving to another artist the old one must not show
  // (or be taken for the new one: following, the sidebar's name and photo)
  const [loaded, setListing] = useState<YtListing & { for?: string } | null>(null);
  const listing = loaded && loaded.for === `${kind}:${id}` ? loaded : null;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setListing(null);
    const load = kind === 'playlist' ? fetchYtPlaylist(id) : fetchYtChannel(id);
    load
      .then((l) => {
        if (!alive) return;
        setListing({ ...l, for: `${kind}:${id}` });
        if (!l.tracks.length && !l.shelves?.length) setError('Nothing to play here.');
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : 'Could not load this page.');
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [kind, id, retry]);

  return { listing, error, loading: loading || (!listing && !error) };
}

export function YtHero({
  title,
  description,
  artwork,
  seed,
  count,
  total,
  tracks,
  context,
  badge,
  follow,
  save,
  notice,
}: {
  title: string;
  description?: string;
  artwork?: string;
  seed: string;
  count: number;
  total: number;
  tracks: YtListing['tracks'];
  context: string;
  badge: string;
  follow?: { following: boolean; onToggle: () => void };
  /** Playlists: save into the library (or open the saved copy). */
  save?: { saved: boolean; busy: boolean; onSave: () => void };
  /** Shown under the count and disables Play — e.g. every video is blocked. */
  notice?: string;
}) {
  return (
    <CollectionHero
      art={<Cover url={artwork} seed={seed} size="100%" radius={10} />}
      backdropUrl={artwork}
      title={title}
      subtitle={badge}
      meta={
        <>
          {count} songs{total ? ` · ${formatTotal(total)}` : ''}
          {notice && <div>{notice}</div>}
        </>
      }
      description={description}
      playable={!!tracks.length && !notice}
      onPlay={() => player.playTracks(tracks, 0, context)}
      onShuffle={() => player.shufflePlay(tracks, context)}
      extra={
        save ? (
          <button className={`hero-pill ${save.saved ? '' : 'tinted'}`} onClick={save.onSave} disabled={save.busy}>
            {save.saved ? (
              <>
                <IconCheck size={16} /> In Library
              </>
            ) : (
              <>
                <IconPlus size={16} /> {save.busy ? 'Adding…' : 'Add to Library'}
              </>
            )}
          </button>
        ) : follow && (
          <button className={`hero-pill ${follow.following ? '' : 'tinted'}`} onClick={follow.onToggle}>
            {follow.following ? (
              <>
                <IconCheck size={16} /> Following
              </>
            ) : (
              <>
                <IconPlus size={16} /> Follow
              </>
            )}
          </button>
        )
      }
    />
  );
}

export function YoutubePlaylistPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const { listing, error, loading } = useYtListing('playlist', id, attempt);
  const title = listing?.title ?? 'Playlist';
  const total = listing?.tracks.reduce((s, t) => s + (t.duration ?? 0), 0) ?? 0;
  const allBlocked = !!listing?.tracks.length && listing.tracks.every((t) => !!t.extra?.blocked);
  const savedCopy = useStore(libraryStore, (s) => Object.values(s.playlists).find((p) => p.origin === 'youtube' && p.originRef === id));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (savedCopy) return navigate(`/playlist/${savedCopy.id}`);
    if (!listing) return;
    setSaving(true);
    try {
      // the page shows the first pages; the saved copy gets the whole playlist
      const full = await fetchYtPlaylist(id, 'youtube', 20).catch(() => listing);
      const r = await saveYoutubePlaylist(full.title, full.tracks, { ref: id, coverUrl: full.artwork, description: full.description });
      toast(`Added “${r.playlist.name}” to your library · ${r.added} songs`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`page ${listing || loading ? 'collection' : ''}`}>
      <PageHeader title={listing || loading ? '' : title} back floating={!!listing || loading} />
      {loading && <CollectionSkeleton />}
      {!loading && error && (
        <EmptyState icon={<IconRefresh size={36} />} title={error} text={EMPTY_TEXT[error] ?? 'Check your connection and try again.'}>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            <IconRefresh size={16} /> Retry
          </button>
        </EmptyState>
      )}
      {!loading && !error && listing && (
        <>
          <YtHero
            badge="YouTube playlist"
            title={listing.title}
            description={listing.description}
            artwork={listing.artwork}
            seed={listing.title}
            count={listing.tracks.length}
            total={total}
            tracks={listing.tracks}
            context={`YouTube: ${listing.title}`}
            save={allBlocked ? undefined : { saved: !!savedCopy, busy: saving, onSave: () => void save() }}
            notice={
              allBlocked ? 'YouTube marks every video here as unavailable (blocked or removed), so none of them can play.' : undefined
            }
          />
          <div className="tracklist">
            {listing.tracks.map((t, i) => (
              <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(listing.tracks, i, `YouTube: ${listing.title}`)} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function YoutubeChannelPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const { listing, error, loading } = useYtListing('channel', id, attempt);
  const following = useIsFollowing(id, listing?.title);
  const title = listing?.title ?? 'Artist';
  // keep a followed artist's photo and name up to date for the sidebar
  useEffect(() => {
    if (listing) refreshFollow(id, { name: listing.title, thumb: listing.artwork });
  }, [id, listing]);
  // channels with no uploads of their own (YouTube Music artists) play their top songs
  const heroTracks = listing?.tracks.length ? listing.tracks : listing?.shelves?.find((s) => s.kind === 'songs')?.tracks ?? [];
  const total = heroTracks.reduce((s, t) => s + (t.duration ?? 0), 0);

  return (
    <div className={`page ${listing || loading ? 'collection' : ''}`}>
      <PageHeader title={listing || loading ? '' : title} back floating={!!listing || loading} />
      {loading && <CollectionSkeleton />}
      {!loading && error && (
        <EmptyState icon={<IconRefresh size={36} />} title={error} text={EMPTY_TEXT[error] ?? 'Check your connection and try again.'}>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            <IconRefresh size={16} /> Retry
          </button>
        </EmptyState>
      )}
      {!loading && !error && listing && (
        <>
          <YtHero
            badge="YouTube channel"
            title={listing.title}
            description={listing.description}
            artwork={listing.artwork}
            seed={listing.title}
            count={heroTracks.length}
            total={total}
            tracks={heroTracks}
            context={`YouTube: ${listing.title}`}
            follow={{
              following,
              onToggle: () => void toggleFollow({ id, name: listing.title, thumb: listing.artwork }),
            }}
          />
          <ArtistSections listing={listing} />
          <OnSoundCloud name={listing.title} />
        </>
      )}
    </div>
  );
}

type Category = 'all' | 'songs' | 'albums' | 'videos' | 'playlists' | 'uploads';

const CATEGORY_LABEL: Record<Category, string> = {
  all: 'All',
  songs: 'Songs',
  albums: 'Albums',
  videos: 'Videos',
  playlists: 'Playlists',
  uploads: 'Uploads',
};

const categoryOf = (kind: YtArtistShelf['kind']): Category =>
  kind === 'songs' ? 'songs' : kind === 'albums' || kind === 'singles' ? 'albums' : kind === 'videos' ? 'videos' : kind === 'playlists' ? 'playlists' : 'all';

/**
 * A music artist's page in categories, like YouTube Music / Apple Music: Top Songs, Albums,
 * Singles & EPs, Videos, Playlists, similar artists, then the channel's uploads. Chips on top
 * narrow it to one category, shown in full.
 */
/** Lower case, no accents or Arabic diacritics, ی/ي and ک/ك the same, so typing finds what it looks like. */
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟ]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();

/** Every word typed has to appear somewhere in the text. */
const matches = (q: string, ...texts: (string | undefined)[]) => {
  const hay = fold(texts.filter(Boolean).join(' '));
  return fold(q)
    .split(' ')
    .every((w) => hay.includes(w));
};

/** Search inside one artist's page: their songs, videos and uploads, albums, playlists and similar artists. */
function ArtistSearchResults({ listing, query }: { listing: YtListing; query: string }) {
  const shelves = listing.shelves ?? [];
  const seen = new Set<string>();
  const songs = [...shelves.flatMap((s) => s.tracks ?? []), ...listing.tracks].filter(
    (t) => !seen.has(t.id) && seen.add(t.id) && matches(query, t.title, t.album, t.artist),
  );
  const seenE = new Set<string>();
  const collections = shelves
    .filter((s) => s.kind !== 'artists')
    .flatMap((s) => s.entities ?? [])
    .filter((e) => !seenE.has(e.path) && seenE.add(e.path) && matches(query, e.title, e.subtitle));
  const artists = shelves.filter((s) => s.kind === 'artists').flatMap((s) => s.entities ?? []).filter((e) => matches(query, e.title));

  if (!songs.length && !collections.length && !artists.length) {
    return <p className="dim artist-search-empty">Nothing called “{query.trim()}” on this page.</p>;
  }
  return (
    <>
      {songs.length > 0 && (
        <section>
          <h2 className="section-title">Songs · {songs.length}</h2>
          <div className="tracklist">
            {songs.map((t, i) => (
              <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(songs, i, `${listing.title}: “${query.trim()}”`)} />
            ))}
          </div>
        </section>
      )}
      {collections.length > 0 && (
        <section>
          <h2 className="section-title">Albums & Playlists</h2>
          <div className="card-grid">
            {collections.map((e) => (
              <EntityCard key={e.path} e={e} />
            ))}
          </div>
        </section>
      )}
      {artists.length > 0 && <ArtistShelf title="Artists" entities={artists} />}
    </>
  );
}

export function ArtistSections({ listing, platform = 'YouTube' }: { listing: YtListing; platform?: string }) {
  const [cat, setCat] = useState<Category>('all');
  const [allUploads, setAllUploads] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const shelves = listing.shelves ?? [];
  const context = `${platform}: ${listing.title}`;
  const present = new Set(shelves.map((s) => categoryOf(s.kind)));
  const cats = (['all', 'songs', 'albums', 'videos', 'playlists', 'uploads'] as Category[]).filter(
    (c) => c === 'all' || (c === 'uploads' ? listing.tracks.length > 0 : present.has(c)),
  );

  const uploads = (limit?: number) => (
    <section>
      <h2 className="section-title">Uploads</h2>
      <div className="tracklist">
        {(limit ? listing.tracks.slice(0, limit) : listing.tracks).map((t, i) => (
          <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(listing.tracks, i, context)} />
        ))}
      </div>
      {limit && listing.tracks.length > limit && (
        <button className="btn subtle see-all-btn" onClick={() => setAllUploads(true)}>
          Show all {listing.tracks.length}
        </button>
      )}
    </section>
  );

  const toolbar = (
    <div className="chips artist-chips" role="tablist">
      {cats.length > 2 &&
        cats.map((c) => (
          <button
            key={c}
            role="tab"
            aria-selected={cat === c && !query}
            className={`chip ${cat === c && !query ? 'active' : ''}`}
            onClick={() => {
              setCat(c);
              setQuery('');
              setSearching(false);
            }}
          >
            {CATEGORY_LABEL[c]}
          </button>
        ))}
      {searching ? (
        <label className={`chip artist-search ${query ? 'active-search' : ''}`}>
          <IconSearch size={15} />
          <input
            autoFocus
            type="search"
            dir="auto"
            placeholder={`Search ${listing.title.replace(/\s*-\s*Topic$/i, '')}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('');
                setSearching(false);
              }
            }}
          />
          <button
            type="button"
            className="artist-search-close"
            aria-label="Close search"
            onClick={() => {
              setQuery('');
              setSearching(false);
            }}
          >
            <IconClose size={14} />
          </button>
        </label>
      ) : (
        <button className="chip artist-search-btn" aria-label="Search this artist" title="Search this artist" onClick={() => setSearching(true)}>
          <IconSearch size={16} />
        </button>
      )}
    </div>
  );

  if (query.trim()) {
    return (
      <div className="artist-sections">
        {toolbar}
        <ArtistSearchResults listing={listing} query={query} />
      </div>
    );
  }

  // not a music artist: just the uploads, as before
  if (!shelves.length) {
    return (
      <div className="artist-sections">
        {listing.tracks.length > 0 && toolbar}
        {uploads()}
      </div>
    );
  }

  const visible = cat === 'all' ? shelves : shelves.filter((s) => categoryOf(s.kind) === cat);

  return (
    <div className="artist-sections">
      {toolbar}
      {cat !== 'uploads' &&
        visible.map((sh) => {
          const more = sh.morePath ? () => navigate(sh.morePath!) : undefined;
          if (sh.kind === 'songs' && sh.tracks) {
            return cat === 'all' ? (
              <SongGrid key={sh.title} title={sh.title} tracks={sh.tracks} onMore={more} />
            ) : (
              <section key={sh.title}>
                <SectionHeader title={sh.title} onMore={more} />
                <div className="tracklist">
                  {sh.tracks.map((t, i) => (
                    <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(sh.tracks!, i, `${listing.title}: ${sh.title}`)} />
                  ))}
                </div>
              </section>
            );
          }
          if (sh.kind === 'videos' && sh.tracks) {
            return (
              <CardShelf key={sh.title} title={sh.title} tracks={sh.tracks} onMore={more} onPlay={(i) => player.playTracks(sh.tracks!, i, `${listing.title}: ${sh.title}`)} />
            );
          }
          if (sh.kind === 'artists' && sh.entities) return <ArtistShelf key={sh.title} title={sh.title} entities={sh.entities} />;
          if (!sh.entities) return null;
          return (
            <section key={sh.title}>
              <SectionHeader title={sh.title} onMore={more} />
              <div className={cat === 'all' ? 'h-scroll' : 'card-grid'}>
                {sh.entities.map((e) => (
                  <EntityCard key={e.path} e={e} />
                ))}
              </div>
            </section>
          );
        })}
      {(cat === 'all' || cat === 'uploads') && listing.tracks.length > 0 && uploads(cat === 'all' && !allUploads ? 10 : undefined)}
    </div>
  );
}
