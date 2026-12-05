import { useEffect, useRef, useState } from 'react';
import { parsePlaylistFile } from '../../import/csv';
import {
  fetchSpotifyLikedSongs,
  fetchSpotifyPlaylist,
  listMyPlaylists,
  parseSpotifyPlaylistId,
  spotifyConnected,
  spotifyLogin,
  spotifyLogout,
  type SpotifyPlaylistSummary,
} from '../../import/spotify';
import { parseYoutubeLink, type YoutubeLink } from '../../import/youtube';
import { fetchYtPlaylist, fetchYtVideos } from '../../sources/youtube';
import { isSoundcloudLink, readScLink, soundcloudAvailable } from '../../sources/soundcloud';
import { importPlaylist, saveYoutubePlaylist, youtubePlaylistIn } from '../../lib/library';
import { settingsStore } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { errorText } from '../../lib/toast';
import type { ImportOrigin, TrackMeta } from '../../lib/types';
import { Cover, PageHeader, ProgressBar, Segmented, SkeletonRows } from '../components';
import { IconCheck, IconFolder, IconLink } from '../icons';
import { navigate } from '../router';

type Tab = 'spotify' | 'youtube' | 'soundcloud' | 'file';

interface Job {
  phase: 'reading' | 'matching' | 'done' | 'error';
  name?: string;
  done: number;
  total: number;
  result?: { id: string; matched: number; missing: number };
  error?: string;
}

export function ImportPage() {
  const [tab, setTab] = useState<Tab>(() => (location.hash.includes('spotify') || spotifyConnected() ? 'spotify' : 'file'));
  const [job, setJob] = useState<Job | null>(null);

  async function run(origin: ImportOrigin, read: (onProgress: (n: number, t: number) => void) => Promise<{ name: string; tracks: TrackMeta[]; coverUrl?: string; description?: string }>, ref?: string) {
    setJob({ phase: 'reading', done: 0, total: 0 });
    try {
      const data = await read((n, t) => setJob({ phase: 'reading', done: n, total: t }));
      if (!data.tracks.length) throw new Error('No songs found in this playlist.');
      setJob({ phase: 'matching', name: data.name, done: 0, total: data.tracks.length });
      const r = await importPlaylist(data.name, data.tracks, origin, {
        ref,
        coverUrl: data.coverUrl,
        description: data.description,
        onProgress: (d, t) => setJob({ phase: 'matching', name: data.name, done: d, total: t }),
      });
      setJob({ phase: 'done', name: data.name, done: r.matched, total: data.tracks.length, result: { id: r.playlist.id, matched: r.matched, missing: r.missing } });
    } catch (err) {
      setJob({ phase: 'error', done: 0, total: 0, error: errorText(err) });
    }
  }

  /** YouTube playlists come in as they are: their songs already play from YouTube. */
  async function runYoutube(link: YoutubeLink, name: string) {
    setJob({ phase: 'reading', done: 0, total: 0 });
    try {
      const listing =
        link.kind === 'playlist'
          ? await fetchYtPlaylist(link.id, 'youtube', 20)
          : {
              title: name.trim() || 'YouTube mix',
              tracks: await fetchYtVideos(link.ids, 'youtube', (n, t) => setJob({ phase: 'reading', done: n, total: t })),
              artwork: undefined,
              description: undefined,
            };
      if (!listing.tracks.length) throw new Error('No songs found here (videos have to be public or unlisted).');
      const ref = link.kind === 'playlist' ? link.id : videosRef(link.ids);
      const r = await saveYoutubePlaylist(listing.title, listing.tracks, { ref, coverUrl: listing.artwork, description: listing.description });
      setJob({
        phase: 'done',
        name: r.playlist.name,
        done: r.added,
        total: listing.tracks.length,
        result: { id: r.playlist.id, matched: r.added, missing: r.skipped },
      });
    } catch (err) {
      setJob({ phase: 'error', done: 0, total: 0, error: errorText(err) });
    }
  }

  /** SoundCloud links come in as they are too: their songs play straight from SoundCloud. */
  async function runSoundcloud(link: string) {
    setJob({ phase: 'reading', done: 0, total: 0 });
    try {
      const l = await readScLink(link, (n) => setJob({ phase: 'reading', done: n, total: 0 }));
      if (!l.tracks.length) throw new Error('No songs that play in full here (Go+ previews and copy-protected songs are left out).');
      const r = await saveYoutubePlaylist(l.title, l.tracks, { ref: l.ref, coverUrl: l.artwork, description: l.description, origin: 'soundcloud' });
      setJob({ phase: 'done', name: r.playlist.name, done: r.added, total: l.tracks.length, result: { id: r.playlist.id, matched: r.added, missing: r.skipped } });
    } catch (err) {
      setJob({ phase: 'error', done: 0, total: 0, error: errorText(err) });
    }
  }

  const busy = job?.phase === 'reading' || job?.phase === 'matching';

  return (
    <div className="page">
      <PageHeader title="Import playlist" />
      {tab === 'youtube' ? (
        <p className="dim">Paste a link from YouTube or YouTube Music. The songs come in as they are and play straight from YouTube.</p>
      ) : tab === 'soundcloud' ? (
        <p className="dim">Paste a SoundCloud link. The songs come in as they are and play straight from SoundCloud.</p>
      ) : (
        <>
          <p className="dim">
            Importing copies the song list (title, artist, duration, ISRC). Each song is then looked up in your music sources; songs no source has yet are
            kept as “missing” and get linked automatically when you add them later.
          </p>
          <p className="dim small">
            For missing songs, add the music files from your device (Library → Add files) and they will be linked automatically.
          </p>
        </>
      )}
      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'spotify', label: 'Spotify' },
          { value: 'youtube', label: 'YouTube' },
          { value: 'soundcloud', label: 'SoundCloud' },
          { value: 'file', label: 'File / text' },
        ]}
      />

      {job && (
        <div className={`import-status ${job.phase}`}>
          {job.phase === 'reading' && (
            <>
              <div>Reading playlist… {job.total ? `${job.done}/${job.total}` : ''}</div>
              <ProgressBar value={job.done} max={job.total || 1} />
            </>
          )}
          {job.phase === 'matching' && (
            <>
              <div>
                Matching “{job.name}” against your sources… {job.done}/{job.total}
              </div>
              <ProgressBar value={job.done} max={job.total} />
            </>
          )}
          {job.phase === 'done' && job.result && (
            <>
              <div className="row-gap">
                <IconCheck size={18} /> Imported “{job.name}”: {job.result.matched} ready to play, {job.result.missing} missing
              </div>
              <div className="toolbar">
                <button className="btn primary" onClick={() => navigate(`/playlist/${job.result!.id}`)}>
                  Open playlist
                </button>
                <button className="btn" onClick={() => setJob(null)}>
                  Import another
                </button>
              </div>
            </>
          )}
          {job.phase === 'error' && (
            <>
              <div className="error-text">{job.error}</div>
              <button className="btn small" onClick={() => setJob(null)}>
                OK
              </button>
            </>
          )}
        </div>
      )}

      {!busy && job?.phase !== 'done' && (
        <>
          {tab === 'spotify' && <SpotifyImport run={run} />}
          {tab === 'youtube' && <YoutubeImport runYoutube={(link, name) => void runYoutube(link, name)} />}
          {tab === 'soundcloud' && <SoundcloudImport runSoundcloud={(link) => void runSoundcloud(link)} />}
          {tab === 'file' && <FileImport run={run} />}
        </>
      )}
    </div>
  );
}

type RunFn = (
  origin: ImportOrigin,
  read: (onProgress: (n: number, t: number) => void) => Promise<{ name: string; tracks: TrackMeta[]; coverUrl?: string; description?: string }>,
  ref?: string,
) => Promise<void>;

function SpotifyImport({ run }: { run: RunFn }) {
  const clientId = useStore(settingsStore, (s) => s.spotifyClientId);
  const [connected, setConnected] = useState(spotifyConnected());
  const [lists, setLists] = useState<SpotifyPlaylistSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState('');

  useEffect(() => {
    if (!connected) return;
    listMyPlaylists()
      .then(setLists)
      .catch((e) => setError(errorText(e)));
  }, [connected]);

  if (!clientId) {
    return (
      <div className="card-box">
        <h3>Connect Spotify (one-time setup)</h3>
        <ol className="steps">
          <li>
            Open <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com/dashboard</a> and create an app (Web API).
          </li>
          <li>Add the Redirect URI shown in Settings → Connections.</li>
          <li>Paste the app's Client ID in Settings → Connections.</li>
        </ol>
        <p className="dim small">Only playlist names and song info are read. No Spotify audio is used.</p>
        <button className="btn primary" onClick={() => navigate('/settings')}>
          Open Settings
        </button>
      </div>
    );
  }

  if (!connected) {
    return (
      <div className="card-box">
        <h3>Spotify</h3>
        <p className="dim">Sign in to list your playlists. You'll come back here after signing in.</p>
        {error && <div className="error-text">{error}</div>}
        <button className="btn primary" onClick={() => spotifyLogin().catch((e) => setError(errorText(e)))}>
          Connect Spotify
        </button>
      </div>
    );
  }

  const id = parseSpotifyPlaylistId(url);
  return (
    <div className="stack">
      <div className="inline-form">
        <IconLink size={18} />
        <input placeholder="Paste a Spotify playlist link" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn small primary" disabled={!id} onClick={() => id && run('spotify', (p) => fetchSpotifyPlaylist(id, p), id)}>
          Import
        </button>
      </div>
      {error && <div className="error-text">{error}</div>}
      <button className="list-row" onClick={() => run('spotify', (p) => fetchSpotifyLikedSongs(p), 'liked')}>
        <div className="cover cover-fallback" style={{ width: 52, height: 52, borderRadius: 6, background: 'linear-gradient(135deg,#4f46e5,#a5b4fc)' }}>
          ♥
        </div>
        <div className="track-text">
          <div className="track-title">Liked Songs</div>
          <div className="track-sub">Your saved tracks on Spotify</div>
        </div>
      </button>
      {!lists && !error && <SkeletonRows count={5} />}
      {lists?.map((l) => (
        <button key={l.id} className="list-row" onClick={() => run('spotify', (p) => fetchSpotifyPlaylist(l.id, p), l.id)}>
          <Cover url={l.image} seed={l.name} size={52} radius={6} />
          <div className="track-text">
            <div className="track-title" dir="auto">{l.name}</div>
            <div className="track-sub" dir="auto">
              {l.total} songs · {l.owner}
            </div>
          </div>
        </button>
      ))}
      <button
        className="link-btn"
        onClick={() => {
          spotifyLogout();
          setConnected(false);
          setLists(null);
        }}
      >
        Disconnect Spotify
      </button>
    </div>
  );
}

/** A stable short key for a list of video ids, so importing the same list again updates it. */
function videosRef(ids: string[]): string {
  let h = 5381;
  for (const c of ids.join(',')) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
  return 'videos:' + (h >>> 0).toString(36) + ':' + ids.length;
}

function YoutubeImport({ runYoutube }: { runYoutube: (link: YoutubeLink, name: string) => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const link = parseYoutubeLink(url);
  const ref = link ? (link.kind === 'playlist' ? link.id : videosRef(link.ids)) : null;
  const saved = ref ? youtubePlaylistIn(ref) : undefined;
  return (
    <div className="stack">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (link) runYoutube(link, name);
        }}
      >
        <div className="inline-form">
          <IconLink size={18} />
          <input
            placeholder="Paste a YouTube or YouTube Music link"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn small primary" disabled={!link}>
            {saved ? 'Update' : 'Import'}
          </button>
        </div>
        {link?.kind === 'videos' && !saved && (
          <div className="inline-form">
            <input placeholder={`Playlist name (${link.ids.length} song${link.ids.length === 1 ? '' : 's'})`} value={name} onChange={(e) => setName(e.target.value)} dir="auto" />
          </div>
        )}
      </form>
      {url.trim() && !link && <div className="error-text small">That doesn't look like a YouTube link to a playlist or to videos.</div>}
      {link?.kind === 'videos' && <div className="dim small">{link.ids.length} song{link.ids.length === 1 ? '' : 's'} in this link.</div>}
      {saved && <div className="dim small">Already in your library as “{saved.name}”. Importing again adds its new songs.</div>}
      <p className="dim small">
        Playlists, albums and mixes (links with “list=”), lists of videos (watch_videos?video_ids=…) and single songs. Public and unlisted only. No API
        key is needed.
      </p>
    </div>
  );
}

function SoundcloudImport({ runSoundcloud }: { runSoundcloud: (link: string) => void }) {
  const [url, setUrl] = useState('');
  const ok = isSoundcloudLink(url);
  if (!soundcloudAvailable()) {
    return (
      <div className="card-box">
        <h3>SoundCloud</h3>
        <p className="dim">
          SoundCloud import works in the tune app for Windows and Android, with SoundCloud switched on in Settings → Music sources. A browser page is not
          allowed to read SoundCloud.
        </p>
      </div>
    );
  }
  return (
    <div className="stack">
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) runSoundcloud(url);
        }}
      >
        <IconLink size={18} />
        <input placeholder="Paste a SoundCloud link" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} />
        <button type="submit" className="btn small primary" disabled={!ok}>
          Import
        </button>
      </form>
      {url.trim() && !ok && <div className="error-text small">That doesn't look like a SoundCloud link.</div>}
      <p className="dim small">
        Playlists and albums (soundcloud.com/artist/sets/…), someone's likes (soundcloud.com/name/likes), an artist's tracks (soundcloud.com/name) or one
        song. Short links (on.soundcloud.com/…) work too. Importing the same link again updates the saved playlist. Go+ previews and copy-protected songs
        are left out.
      </p>
    </div>
  );
}

function FileImport({ run }: { run: RunFn }) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<{ tracks: TrackMeta[]; format: string } | null>(null);

  useEffect(() => {
    setPreview(text.trim() ? parsePlaylistFile(text) : null);
  }, [text]);

  return (
    <div className="stack">
      <p className="dim small">
        Works with CSV exports from Exportify, TuneMyMusic, Soundiiz and most other tools (any platform: Spotify, Apple Music, Deezer…), or a plain list
        with one “Artist - Title” per line.
      </p>
      <button className="btn" onClick={() => input.current?.click()}>
        <IconFolder size={18} /> Choose CSV / TXT file
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,.txt,.tsv,text/csv,text/plain"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setName(f.name.replace(/\.[^.]+$/, ''));
          setText(await f.text());
        }}
      />
      <textarea
        className="textarea"
        rows={6}
        placeholder={'…or paste here:\nDaft Punk - Get Lucky\nGoogoosh - Talaagh'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        dir="auto"
      />
      {preview && (
        <>
          <div className="dim small">
            {preview.format}: {preview.tracks.length} songs found
            {preview.tracks[0] ? ` · first: ${preview.tracks[0].artist ? preview.tracks[0].artist + ' - ' : ''}${preview.tracks[0].title}` : ''}
          </div>
          <div className="inline-form">
            <input placeholder="Playlist name" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              className="btn small primary"
              disabled={!preview.tracks.length}
              onClick={() => run('file', async () => ({ name: name.trim() || 'Imported playlist', tracks: preview.tracks }))}
            >
              Import
            </button>
          </div>
        </>
      )}
    </div>
  );
}
