import { useState } from 'react';
import {
  deletePlaylist,
  downloadTracks,
  isMissing,
  libraryStore,
  moveInPlaylist,
  playableItems,
  rematchMissing,
  removeFromPlaylist,
  updatePlaylist,
} from '../../lib/library';
import { useStore } from '../../lib/store';
import { toast } from '../../lib/toast';
import type { Playlist, PlaylistItem, TrackMeta } from '../../lib/types';
import { player } from '../../player/player';
import { EmptyState, MenuItem, MissingRow, openSheet, PageHeader, TrackRow } from '../components';
import { formatTotal } from '../hooks';
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconClose,
  IconDownload,
  IconImport,
  IconMore,
  IconPlay,
  IconRefresh,
  IconShuffle,
  IconTrash,
} from '../icons';
import { navigate } from '../router';
import { PlaylistCover } from './Browse';

function csvEscape(v: string | number | undefined) {
  const s = v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Saves missing songs as CSV, so you can find / buy them and add the files. */
function exportMissing(rows: { playlist: string; meta: TrackMeta }[], filename: string) {
  const lines = [
    'Playlist,Artist,Title,Album,Duration (s),ISRC',
    ...rows.map(({ playlist, meta }) =>
      [playlist, meta.artist, meta.title, meta.album, meta.duration ? Math.round(meta.duration) : '', meta.isrc].map(csvEscape).join(','),
    ),
  ];
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function runRematch() {
  toast('Looking for missing songs in your sources…');
  const found = await rematchMissing();
  toast(found ? `Found ${found} more song${found === 1 ? '' : 's'}` : 'No new matches yet');
}

function PlaylistMenu({ p }: { p: Playlist }) {
  const missing = p.items.filter(isMissing);
  return (
    <div className="menu">
      <MenuItem
        icon={<IconCheck size={20} />}
        label="Rename"
        onClick={() => {
          const name = prompt('Playlist name', p.name);
          if (name?.trim()) void updatePlaylist(p.id, { name: name.trim() });
        }}
      />
      {missing.length > 0 && <MenuItem icon={<IconRefresh size={20} />} label="Look for missing songs again" onClick={() => void runRematch()} />}
      {missing.length > 0 && (
        <MenuItem
          icon={<IconImport size={20} />}
          label="Export missing songs (CSV)"
          onClick={() => exportMissing(missing.map((i) => ({ playlist: p.name, meta: i.meta })), `${p.name} - missing.csv`)}
        />
      )}
      {p.coverUrl && <MenuItem icon={<IconClose size={20} />} label="Use song covers instead" onClick={() => void updatePlaylist(p.id, { coverUrl: undefined })} />}
      <MenuItem
        icon={<IconTrash size={20} />}
        label="Delete playlist"
        danger
        onClick={async () => {
          if (!confirm(`Delete "${p.name}"? Songs stay in your library.`)) return;
          await deletePlaylist(p.id);
          navigate('/library/playlists');
        }}
      />
    </div>
  );
}

export function PlaylistPage({ id }: { id: string }) {
  const p = useStore(libraryStore, (s) => s.playlists[id]);
  const tracks = useStore(libraryStore, (s) => s.tracks);
  const [showMissing, setShowMissing] = useState(true);

  if (!p) {
    return (
      <div className="page">
        <PageHeader title="Playlist" back />
        <EmptyState title="Playlist not found" />
      </div>
    );
  }

  const playable = playableItems(p);
  const missing = p.items.filter(isMissing);
  const total = playable.reduce((s, t) => s + (t.duration ?? 0), 0);
  const notOffline = playable.filter((t) => !t.offline);

  const rowMenu = (item: PlaylistItem, index: number) => (
    <>
      <MenuItem icon={<IconArrowUp size={20} />} label="Move up" disabled={index === 0} onClick={() => void moveInPlaylist(p.id, index, index - 1)} />
      <MenuItem
        icon={<IconArrowDown size={20} />}
        label="Move down"
        disabled={index === p.items.length - 1}
        onClick={() => void moveInPlaylist(p.id, index, index + 1)}
      />
      <MenuItem icon={<IconClose size={20} />} label="Remove from this playlist" onClick={() => void removeFromPlaylist(p.id, item.key)} />
    </>
  );

  return (
    <div className="page">
      <PageHeader
        title=""
        back
        actions={
          <button className="icon-btn" aria-label="Playlist options" onClick={() => openSheet(<PlaylistMenu p={p} />, p.name)}>
            <IconMore />
          </button>
        }
      />
      <div className="playlist-hero">
        <PlaylistCover playlist={p} size={180} />
        <div className="playlist-meta">
          <h1 dir="auto">{p.name}</h1>
          {p.description && <p className="dim small" dir="auto">{p.description.replace(/<[^>]+>/g, '')}</p>}
          <div className="dim small">
            {p.items.length} songs{total ? `, ${formatTotal(total)}` : ''}
            {p.origin !== 'manual' ? `. Imported from ${p.origin === 'file' ? 'a file' : p.origin === 'youtube' ? 'YouTube' : 'Spotify'}` : ''}
          </div>
          <div className="toolbar">
            <button className="btn primary" disabled={!playable.length} onClick={() => player.playTracks(playable, 0, p.name)}>
              <IconPlay size={16} /> Play
            </button>
            <button className="btn" disabled={!playable.length} onClick={() => player.shufflePlay(playable, p.name)}>
              <IconShuffle size={16} /> Shuffle
            </button>
            {notOffline.length > 0 && (
              <button className="btn" onClick={() => downloadTracks(notOffline)}>
                <IconDownload size={16} /> Download
              </button>
            )}
          </div>
        </div>
      </div>

      {missing.length > 0 && (
        <div className="banner">
          <span>
            {missing.length} of {p.items.length} songs aren't in your sources yet.
          </span>
          <button className="link-btn" onClick={() => setShowMissing((v) => !v)}>
            {showMissing ? 'Hide' : 'Show'}
          </button>
          <button className="link-btn" onClick={() => void runRematch()}>
            Retry
          </button>
        </div>
      )}

      {!p.items.length && <EmptyState title="This playlist is empty" text="Add songs from any song's ⋯ menu." />}

      {p.items.map((item, index) => {
        const t = item.trackId ? tracks[item.trackId] : undefined;
        if (!t) {
          return showMissing ? <MissingRow key={item.key} meta={item.meta} onRemove={() => void removeFromPlaylist(p.id, item.key)} /> : null;
        }
        return (
          <TrackRow
            key={item.key}
            track={t}
            onPlay={() => player.playTracks(playable, playable.indexOf(t), p.name)}
            extraMenu={rowMenu(item, index)}
          />
        );
      })}
    </div>
  );
}

export function MissingPage() {
  const playlists = useStore(libraryStore, (s) => s.playlists);
  const groups = Object.values(playlists)
    .map((p) => ({ p, items: p.items.filter(isMissing) }))
    .filter((g) => g.items.length);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="page">
      <PageHeader title="Missing songs" back />
      <p className="dim">
        These songs are in your imported playlists, but none of your music sources has them yet. Add the files (or a source that
        has them) and tap “Look again”. They will be linked automatically.
      </p>
      <div className="toolbar">
        <button className="btn primary" disabled={!total} onClick={() => void runRematch()}>
          <IconRefresh size={16} /> Look again
        </button>
        <button
          className="btn"
          disabled={!total}
          onClick={() => exportMissing(groups.flatMap((g) => g.items.map((i) => ({ playlist: g.p.name, meta: i.meta }))), 'missing-songs.csv')}
        >
          <IconImport size={16} /> Export CSV
        </button>
      </div>
      {!total && <EmptyState icon={<IconCheck size={36} />} title="Nothing missing" text="Every playlist song plays." />}
      {groups.map((g) => (
        <section key={g.p.id}>
          <button className="section-title link" onClick={() => navigate(`/playlist/${g.p.id}`)}>
            {g.p.name} <span className="dim">· {g.items.length}</span>
          </button>
          {g.items.map((i) => (
            <MissingRow key={i.key} meta={i.meta} />
          ))}
        </section>
      ))}
    </div>
  );
}
