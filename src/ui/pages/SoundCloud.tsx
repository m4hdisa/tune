import { useEffect, useState } from 'react';
import { fetchScPlaylist, fetchScUser, soundcloudAvailable } from '../../sources/soundcloud';
import type { YtListing } from '../../sources/youtube';
import type { SearchEntity } from '../../lib/types';
import { refreshFollow, toggleFollow, useIsFollowing } from '../../lib/follows';
import { libraryStore, saveYoutubePlaylist } from '../../lib/library';
import { useStore } from '../../lib/store';
import { errorText, toast } from '../../lib/toast';
import { navigate } from '../router';
import { player } from '../../player/player';
import { CollectionSkeleton, EmptyState, PageHeader, TrackRow } from '../components';
import { ArtistShelf } from './Browse';
import { ArtistSections, YtHero } from './Youtube';
import { IconRefresh } from '../icons';

/**
 * SoundCloud artist and album / playlist pages, read straight from SoundCloud's web API like search
 * (src/sources/soundcloud.ts) and laid out like the YouTube ones: popular songs, albums, singles,
 * playlists, related artists and all their tracks. Windows and Android app only (no CORS).
 */

type Loaded<T> = T & { for: string };

function useLoad<T>(key: string, load: () => Promise<T>, retry: number) {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = loaded && loaded.for === key ? loaded : null;

  useEffect(() => {
    let alive = true;
    setError(null);
    setLoaded(null);
    if (!soundcloudAvailable()) {
      setError('SoundCloud is not available here');
      return;
    }
    load()
      .then((v) => alive && setLoaded({ ...v, for: key }))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Could not load this page.'));
    return () => {
      alive = false;
    };
  }, [key, retry]);

  return { data, error, loading: !data && !error };
}

const UNAVAILABLE_TEXT =
  'SoundCloud pages open in the tune app for Windows and Android, with SoundCloud switched on in Settings → Sources.';

function ErrorState({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={<IconRefresh size={36} />}
      title={error}
      text={error === 'SoundCloud is not available here' ? UNAVAILABLE_TEXT : 'Check your connection and try again.'}
    >
      <button className="btn" onClick={onRetry}>
        <IconRefresh size={16} /> Retry
      </button>
    </EmptyState>
  );
}

export function SoundCloudUserPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const { data: listing, error, loading } = useLoad<YtListing>(`user:${id}`, () => fetchScUser(id), attempt);
  const followId = `sc:${id}`;
  const following = useIsFollowing(followId, listing?.title);
  useEffect(() => {
    if (listing) refreshFollow(followId, { name: listing.title, thumb: listing.artwork });
  }, [followId, listing]);
  const heroTracks = listing?.shelves?.find((s) => s.kind === 'songs')?.tracks ?? listing?.tracks ?? [];
  const total = heroTracks.reduce((s, t) => s + (t.duration ?? 0), 0);

  return (
    <div className={`page ${listing || loading ? 'collection' : ''}`}>
      <PageHeader title={listing || loading ? '' : 'Artist'} back floating={!!listing || loading} />
      {loading && <CollectionSkeleton />}
      {error && <ErrorState error={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {listing && (
        <>
          <YtHero
            badge="SoundCloud artist"
            title={listing.title}
            description={listing.description}
            artwork={listing.artwork}
            seed={listing.title}
            count={heroTracks.length}
            total={total}
            tracks={heroTracks}
            context={`SoundCloud: ${listing.title}`}
            follow={{
              following,
              onToggle: () => void toggleFollow({ id: followId, name: listing.title, thumb: listing.artwork }),
            }}
          />
          {!listing.tracks.length && !listing.shelves?.length ? (
            <p className="dim">No songs that play in full here (SoundCloud Go+ previews are left out).</p>
          ) : (
            <ArtistSections listing={listing} platform="SoundCloud" />
          )}
        </>
      )}
    </div>
  );
}

export function SoundCloudPlaylistPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const { data: listing, error, loading } = useLoad<YtListing & { by?: SearchEntity }>(`playlist:${id}`, () => fetchScPlaylist(id), attempt);
  const total = listing?.tracks.reduce((s, t) => s + (t.duration ?? 0), 0) ?? 0;
  const context = `SoundCloud: ${listing?.title ?? ''}`;
  const ref = `playlist:${id}`;
  const savedCopy = useStore(libraryStore, (s) => Object.values(s.playlists).find((p) => p.origin === 'soundcloud' && p.originRef === ref));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (savedCopy) return navigate(`/playlist/${savedCopy.id}`);
    if (!listing) return;
    setSaving(true);
    try {
      const r = await saveYoutubePlaylist(listing.title, listing.tracks, { ref, coverUrl: listing.artwork, description: listing.description, origin: 'soundcloud' });
      toast(`Added “${r.playlist.name}” to your library · ${r.added} songs`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`page ${listing || loading ? 'collection' : ''}`}>
      <PageHeader title={listing || loading ? '' : 'Album'} back floating={!!listing || loading} />
      {loading && <CollectionSkeleton />}
      {error && <ErrorState error={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {listing && (
        <>
          <YtHero
            badge={listing.by ? `SoundCloud · ${listing.by.title}` : 'SoundCloud'}
            title={listing.title}
            description={listing.description}
            artwork={listing.artwork}
            seed={listing.title}
            count={listing.tracks.length}
            total={total}
            tracks={listing.tracks}
            context={context}
            save={listing.tracks.length ? { saved: !!savedCopy, busy: saving, onSave: () => void save() } : undefined}
          />
          <div className="tracklist">
            {listing.tracks.map((t, i) => (
              <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(listing.tracks, i, context)} />
            ))}
          </div>
          {!listing.tracks.length && <p className="dim">None of these songs play in full here (SoundCloud Go+ previews are left out).</p>}
          {listing.by && <ArtistShelf title="Artist" entities={[listing.by]} />}
        </>
      )}
    </div>
  );
}
