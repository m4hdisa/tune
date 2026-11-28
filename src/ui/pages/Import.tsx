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
import { fetchYoutubePlaylist, parseYoutubePlaylistId } from '../../import/youtube';
import { importPlaylist } from '../../lib/library';
import { settingsStore } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { errorText } from '../../lib/toast';
import type { ImportOrigin, TrackMeta } from '../../lib/types';
import { Cover, PageHeader, ProgressBar, Segmented } from '../components';
import { IconCheck, IconFolder, IconLink } from '../icons';
import { navigate } from '../router';

type Tab = 'spotify' | 'youtube' | 'file';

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

  const busy = job?.phase === 'reading' || job?.phase === 'matching';

  return (
    <div className="page">
      <PageHeader title="Import playlist" />
      <p className="dim">
        Importing copies the song list (title, artist, duration, ISRC). Each song is then looked up in your music sources; songs no source has yet are kept as
        “missing” and get linked automatically when you add them later.
      </p>
      <p className="dim small">
        Note: the free sources (Audius, Internet Archive) have independent music and many classic Persian uploads, but not every mainstream song. For missing
        songs, add the music files from your device (Library → Add files) and they will be linked automatically.
      </p>
      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'spotify', label: 'Spotify' },
          { value: 'youtube', label: 'YouTube' },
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
          {tab === 'youtube' && <YoutubeImport run={run} />}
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
      {!lists && !error && <div className="dim small">Loading your playlists… <span className="spinner" /></div>}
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

function YoutubeImport({ run }: { run: RunFn }) {
  const key = useStore(settingsStore, (s) => s.youtubeApiKey);
  const [url, setUrl] = useState('');
  const id = parseYoutubePlaylistId(url);
  if (!key) {
    return (
      <div className="card-box">
        <h3>YouTube playlists</h3>
        <p className="dim">
          Needs a free YouTube Data API key: Google Cloud Console → enable “YouTube Data API v3” → Credentials → API key. Paste it in Settings → Connections.
        </p>
        <button className="btn primary" onClick={() => navigate('/settings')}>
          Open Settings
        </button>
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="inline-form">
        <IconLink size={18} />
        <input placeholder="Paste a YouTube or YouTube Music playlist link" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn small primary" disabled={!id} onClick={() => id && run('youtube', (p) => fetchYoutubePlaylist(id, p), id)}>
          Import
        </button>
      </div>
      <p className="dim small">Public and unlisted playlists. Video titles like “Artist - Song (Official Video)” are cleaned up automatically.</p>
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
