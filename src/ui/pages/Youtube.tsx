import { useEffect, useState } from 'react';
import { fetchYtChannel, fetchYtPlaylist, type YtListing } from '../../sources/youtube';
import { player } from '../../player/player';
import { Cover, EmptyState, PageHeader, TrackRow } from '../components';
import { formatTotal } from '../hooks';
import { IconCheck, IconPlay, IconPlus, IconRefresh, IconShuffle } from '../icons';

/**
 * YouTube playlist and channel pages. Both read straight from InnerTube
 * through the YouTube source (no server of ours) and play the tracks like any
 * other cloud source: they stay out of the library until you save them.
 */

/* ───────────────────────── follow (saved on this device) ───────────────────────── */

export interface YtFollow {
  id: string;
  name: string;
}

const FOLLOWS_KEY = 'tune:yt-follows';

export function readFollows(): YtFollow[] {
  try {
    const list = JSON.parse(localStorage.getItem(FOLLOWS_KEY) || '[]');
    return Array.isArray(list) ? list.filter((f) => typeof f?.id === 'string') : [];
  } catch {
    return [];
  }
}

export function isFollowing(id: string): boolean {
  return readFollows().some((f) => f.id === id);
}

/** Add/remove the artist; returns the new state. */
export function toggleFollow(artist: YtFollow): boolean {
  const list = readFollows();
  const has = list.some((f) => f.id === artist.id);
  const next = has ? list.filter((f) => f.id !== artist.id) : [...list, artist];
  localStorage.setItem(FOLLOWS_KEY, JSON.stringify(next));
  return !has;
}

/**
 * Explanations for errors that are not network problems — the page loaded
 * fine, YouTube just has nothing playable in it (measured: playlists whose
 * every video is region-blocked say "unavailable videos are hidden").
 */
const EMPTY_TEXT: Record<string, string> = {
  'Nothing to play here.': 'YouTube says every video here is unavailable — blocked, removed, or not playable from your region.',
};

function useYtListing(kind: 'playlist' | 'channel', id: string, retry: number) {
  const [listing, setListing] = useState<YtListing | null>(null);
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
        setListing(l);
        if (!l.tracks.length) setError('Nothing to play here.');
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

  return { listing, error, loading };
}

function YtHero({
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
  /** Shown under the count and disables Play — e.g. every video is blocked. */
  notice?: string;
}) {
  return (
    <div className="playlist-hero">
      <Cover url={artwork} seed={seed} size={180} radius={10} />
      <div className="playlist-meta">
        <div className="dim small">{badge}</div>
        <h1 dir="auto">{title}</h1>
        {description && (
          <p className="dim small" dir="auto">
            {description.replace(/<[^>]+>/g, '').slice(0, 300)}
          </p>
        )}
        <div className="dim small">
          {count} songs{total ? `, ${formatTotal(total)}` : ''}
        </div>
        {notice && <div className="dim small">{notice}</div>}
        <div className="toolbar">
          <button className="btn primary" disabled={!tracks.length || !!notice} onClick={() => player.playTracks(tracks, 0, context)}>
            <IconPlay size={16} /> Play
          </button>
          <button className="btn" disabled={!tracks.length || !!notice} onClick={() => player.shufflePlay(tracks, context)}>
            <IconShuffle size={16} /> Shuffle
          </button>
          {follow && (
            <button className={`btn ${follow.following ? '' : 'primary'}`} onClick={follow.onToggle}>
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
          )}
        </div>
      </div>
    </div>
  );
}

export function YoutubePlaylistPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const { listing, error, loading } = useYtListing('playlist', id, attempt);
  const title = listing?.title ?? 'Playlist';
  const total = listing?.tracks.reduce((s, t) => s + (t.duration ?? 0), 0) ?? 0;
  const allBlocked = !!listing?.tracks.length && listing.tracks.every((t) => !!t.extra?.blocked);

  return (
    <div className="page">
      <PageHeader title={title} back />
      {loading && <EmptyState icon={<IconRefresh size={36} />} title="Loading from YouTube…" />}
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
            notice={
              allBlocked ? 'YouTube marks every video here as unavailable (blocked or removed), so none of them can play.' : undefined
            }
          />
          {listing.tracks.map((t, i) => (
            <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(listing.tracks, i, `YouTube: ${listing.title}`)} />
          ))}
        </>
      )}
    </div>
  );
}

export function YoutubeChannelPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  const { listing, error, loading } = useYtListing('channel', id, attempt);
  const [following, setFollowing] = useState(() => isFollowing(id));
  useEffect(() => setFollowing(isFollowing(id)), [id]);
  const title = listing?.title ?? 'Artist';
  const total = listing?.tracks.reduce((s, t) => s + (t.duration ?? 0), 0) ?? 0;

  return (
    <div className="page">
      <PageHeader title={title} back />
      {loading && <EmptyState icon={<IconRefresh size={36} />} title="Loading from YouTube…" />}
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
            count={listing.tracks.length}
            total={total}
            tracks={listing.tracks}
            context={`YouTube: ${listing.title}`}
            follow={{
              following,
              onToggle: () => setFollowing(toggleFollow({ id, name: listing.title })),
            }}
          />
          <h2 className="section-title">Uploads</h2>
          {listing.tracks.map((t, i) => (
            <TrackRow key={t.id} track={t} onPlay={() => player.playTracks(listing.tracks, i, `YouTube: ${listing.title}`)} />
          ))}
        </>
      )}
    </div>
  );
}
