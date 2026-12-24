import { useEffect, useState } from 'react';
import { LYRICS_BACKGROUNDS } from '../LyricsBackdrop';
import type { LyricsBackground } from '../../lib/types';
import { spotifyConnected, spotifyLogout, spotifyRedirectUri } from '../../import/spotify';
import { uid } from '../../lib/db';
import { libraryStore, rematchMissing, removeDownload } from '../../lib/library';
import { clearAllMedia, formatBytes, requestPersistence, storageInfo } from '../../lib/media';
import { ACCENTS, settingsStore, updateSettings } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { toast } from '../../lib/toast';
import type { PlayerStyle, SourceConfig, ThemeMode } from '../../lib/types';
import { EQ_BANDS, EQ_LIMIT, EQ_PRESETS } from '../../player/eq';
import { SOURCE_KINDS } from '../../sources/registry';
import { isNativeApp, isWindowsApp } from '../../lib/platform';
import { APP_VERSION, checkForUpdates } from '../../lib/updates';
import { PageHeader, ProgressBar, Segmented, Toggle } from '../components';
import { IconArrowDown, IconArrowUp, IconCheck, IconChevronRight, IconPlus, IconRefresh, IconTrash } from '../icons';
import { navigate } from '../router';
import { openOutputPicker, useOutputName } from '../OutputPicker';
import { outputSupported } from '../../player/output';

/* ───────────────────────── connection (Windows app: YouTube without a VPN) ───────────────────────── */

type NetMode = 'auto' | 'bridge' | 'off';

interface NetStatus {
  saved: NetMode;
  bridge: boolean;
  status: { mode: NetMode | null; direct: number; bridge: number; failed: number; last: 'direct' | 'bridge' | 'failed' | null };
}

const NET_HINTS: Record<NetMode, string> = {
  auto: 'No VPN needed: tune reaches YouTube by itself and falls back to Bridge (127.0.0.1:2080) when that does not get through.',
  bridge: "Always through Bridge's local proxy. Bridge has to be running.",
  off: "The computer's own connection, VPN or not. tune does nothing special.",
};

async function invokeNet<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function ConnectionSection() {
  const [net, setNet] = useState<NetStatus | null>(null);
  const load = () => invokeNet<NetStatus>('network_status').then(setNet).catch(() => setNet(null));
  useEffect(() => {
    void load();
    const t = window.setInterval(load, 4000);
    return () => window.clearInterval(t);
  }, []);
  if (!net) return null;

  const running: NetMode = net.status.mode ?? 'off';
  const needsRestart = net.saved !== running;
  const s = net.status;
  const seen = s.direct + s.bridge + s.failed;
  const how =
    running === 'off'
      ? 'Using the computer’s own connection.'
      : seen === 0
        ? 'Nothing played from YouTube yet since tune started.'
        : s.last === 'direct'
          ? `Reaching YouTube without a VPN (${s.direct} of ${seen} connections).`
          : s.last === 'bridge'
            ? `Going through Bridge (${s.bridge} of ${seen} connections).`
            : `YouTube could not be reached (${s.failed} of ${seen}). ${net.bridge ? '' : 'Turn on Bridge, or pick “System”.'}`;

  return (
    <section className="settings-section">
      <h2 className="section-title">Connection</h2>
      <Row label="YouTube" hint={NET_HINTS[net.saved]}>
        <Segmented<NetMode>
          value={net.saved}
          onChange={(v) =>
            void invokeNet('network_set', { mode: v })
              .then(load)
              .catch((e) => toast(String(e)))
          }
          options={[
            { value: 'auto', label: 'No VPN' },
            { value: 'bridge', label: 'Bridge' },
            { value: 'off', label: 'System' },
          ]}
        />
      </Row>
      {needsRestart ? (
        <Row label="Restart tune to switch" hint="The connection is set up when tune opens.">
          <button
            className="btn small primary"
            onClick={async () => {
              const { relaunch } = await import('@tauri-apps/plugin-process');
              await relaunch();
            }}
          >
            Restart
          </button>
        </Row>
      ) : (
        <Row label="Now" hint={`${how} Bridge is ${net.bridge ? 'running' : 'not running'}.`} />
      )}
    </section>
  );
}

/* ───────────────────────── install prompt ───────────────────────── */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}
let installEvent: BeforeInstallPromptEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e as BeforeInstallPromptEvent;
});

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function Row({ label, hint, children, onClick }: { label: string; hint?: string; children?: React.ReactNode; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={`setting-row ${onClick ? 'clickable' : ''}`} onClick={onClick}>
      <div className="setting-text">
        <div>{label}</div>
        {hint && <div className="dim small">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </Tag>
  );
}

/* ───────────────────────── sources ───────────────────────── */

function SourcesSection() {
  const sources = useStore(settingsStore, (s) => s.sources);
  const [adding, setAdding] = useState(false);
  const addable = SOURCE_KINDS.filter((k) => !k.builtin);
  const [kind, setKind] = useState(addable[0]?.kind ?? '');
  const [name, setName] = useState('');
  const [options, setOptions] = useState<Record<string, string>>({});
  const kindInfo = SOURCE_KINDS.find((k) => k.kind === kind);

  const save = (next: SourceConfig[]) => updateSettings({ sources: next });
  const move = (i: number, d: number) => {
    const next = [...sources];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };

  return (
    <section className="settings-section">
      <h2 className="section-title">Music sources</h2>
      <p className="dim small">
        Where songs come from. When importing playlists, sources are asked in this order. Add your own kinds of source in <code>src/sources/</code> (see
        template.ts).
      </p>
      {sources.map((s, i) => {
        const info = SOURCE_KINDS.find((k) => k.kind === s.kind);
        return (
          <div key={s.id} className="source-row">
            <div className="setting-text">
              <div>{s.name}</div>
              <div className="dim small">
                {info?.label ?? `Unknown kind "${s.kind}"`}
                {s.options.url ? ` · ${s.options.url}` : ''}
              </div>
            </div>
            <button className="icon-btn subtle" aria-label="Move up" onClick={() => move(i, -1)}>
              <IconArrowUp size={16} />
            </button>
            <button className="icon-btn subtle" aria-label="Move down" onClick={() => move(i, 1)}>
              <IconArrowDown size={16} />
            </button>
            {!info?.builtin && (
              <button
                className="icon-btn subtle"
                aria-label="Remove source"
                onClick={() => confirm(`Remove "${s.name}"? Songs already downloaded keep playing.`) && save(sources.filter((x) => x.id !== s.id))}
              >
                <IconTrash size={16} />
              </button>
            )}
            <Toggle label={`Enable ${s.name}`} checked={s.enabled} onChange={(v) => save(sources.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)))} />
          </div>
        );
      })}
      {adding && kindInfo ? (
        <div className="card-box stack">
          <label className="field">
            <span>Kind</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
              {addable.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <div className="dim small">{kindInfo.description}</div>
          <label className="field">
            <span>Name</span>
            <input value={name} placeholder={kindInfo.label} onChange={(e) => setName(e.target.value)} />
          </label>
          {kindInfo.fields.map((f) => (
            <label key={f.key} className="field">
              <span>{f.label}</span>
              <input
                type={f.type === 'password' ? 'password' : 'text'}
                inputMode={f.type === 'url' ? 'url' : undefined}
                placeholder={f.placeholder}
                value={options[f.key] ?? ''}
                onChange={(e) => setOptions({ ...options, [f.key]: e.target.value })}
              />
            </label>
          ))}
          <div className="toolbar">
            <button
              className="btn primary"
              onClick={() => {
                save([...sources, { id: uid().slice(0, 8), kind, name: name.trim() || kindInfo.label, enabled: true, options }]);
                setAdding(false);
                setName('');
                setOptions({});
                toast('Source added. Missing playlist songs will be looked up again.');
                void rematchMissing();
              }}
            >
              Add source
            </button>
            <button className="btn" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        addable.length > 0 && (
          <button className="btn small" onClick={() => setAdding(true)}>
            <IconPlus size={16} /> Add source
          </button>
        )
      )}
    </section>
  );
}

/* ───────────────────────── storage ───────────────────────── */

function StorageSection() {
  const tracks = useStore(libraryStore, (s) => s.tracks);
  const [info, setInfo] = useState<{ usage: number; quota: number; persisted: boolean } | null>(null);
  const refresh = () => void storageInfo().then(setInfo);
  useEffect(refresh, [tracks]);
  const all = Object.values(tracks);
  const local = all.filter((t) => t.sourceId === 'local').length;
  const downloaded = all.filter((t) => t.offline && t.sourceId !== 'local');

  return (
    <section className="settings-section">
      <h2 className="section-title">Storage & offline</h2>
      {info && (
        <>
          <div className="dim small">
            {formatBytes(info.usage)} used{info.quota ? ` of ~${formatBytes(info.quota)} available to this app` : ''}
          </div>
          <ProgressBar value={info.usage} max={info.quota || 1} />
        </>
      )}
      <Row label={`${local} songs on this device, ${downloaded.length} downloaded`} />
      <Row
        label="Protect downloads from cleanup"
        hint={
          info?.persisted
            ? 'On. The browser will not delete your music to free up space.'
            : 'Asks the browser to keep your music even when the device is low on space. On iOS, install the app to the Home Screen first.'
        }
      >
        {info?.persisted ? (
          <IconCheck />
        ) : (
          <button
            className="btn small"
            onClick={async () => {
              const ok = await requestPersistence();
              toast(ok ? 'Downloads are protected' : 'The browser declined. Installing the app usually helps.');
              refresh();
            }}
          >
            Turn on
          </button>
        )}
      </Row>
      {downloaded.length > 0 && (
        <Row label="Remove all downloads" hint="Songs from remote sources go back to streaming. Files you added from this device stay.">
          <button
            className="btn small danger"
            onClick={async () => {
              if (!confirm(`Remove ${downloaded.length} downloaded songs from this device?`)) return;
              for (const t of downloaded) await removeDownload(t);
              refresh();
            }}
          >
            Remove
          </button>
        </Row>
      )}
      <Row label="Erase everything" hint="Deletes all music files, playlists and settings stored by this app on this device.">
        <button
          className="btn small danger"
          onClick={async () => {
            if (!confirm('Erase ALL music files, playlists and settings from this device? This cannot be undone.')) return;
            await clearAllMedia();
            indexedDB.deleteDatabase('evon');
            localStorage.clear();
            location.reload();
          }}
        >
          Erase
        </button>
      </Row>
    </section>
  );
}

/* ───────────────────────── settings page ───────────────────────── */

export function SettingsPage() {
  const s = useStore(settingsStore);
  const [canInstall, setCanInstall] = useState(!!installEvent);
  useEffect(() => {
    const on = () => setCanInstall(true);
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);

  return (
    <div className="page">
      <PageHeader title="Settings" />

      {!isStandalone() && !isNativeApp() && (
        <section className="settings-section">
          <h2 className="section-title">Install</h2>
          {canInstall && installEvent ? (
            <Row label="Install tune on this device" hint="Opens like an app, works offline, plays from the lock screen.">
              <button className="btn small primary" onClick={() => installEvent?.prompt()}>
                Install
              </button>
            </Row>
          ) : isIOS() ? (
            <Row label="Add to Home Screen" hint="In Safari tap Share → Add to Home Screen. Offline storage and lock-screen controls work best when installed." />
          ) : (
            <Row label="Install from the browser menu" hint="Chrome / Edge: menu → Install app (or Add to Home screen on Android)." />
          )}
        </section>
      )}

      <section className="settings-section">
        <h2 className="section-title">Appearance</h2>
        <Row label="Theme">
          <Segmented<ThemeMode>
            value={s.themeMode}
            onChange={(v) => updateSettings({ themeMode: v })}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
              { value: 'system', label: 'Auto' },
            ]}
          />
        </Row>
        <Row label="Glass" hint="Liquid Glass bends the light behind the tab bar and player (Chrome, Android, Windows app).">
          <Segmented<'classic' | 'liquid'>
            value={s.glassStyle ?? 'classic'}
            onChange={(v) => updateSettings({ glassStyle: v })}
            options={[
              { value: 'classic', label: 'Classic' },
              { value: 'liquid', label: 'Liquid Glass' },
            ]}
          />
        </Row>
        <Row label="Lyrics background" hint="Moving colours taken from the song's cover, or the blurred cover itself.">
          <Segmented<LyricsBackground>
            value={s.lyricsBackground ?? 'fluid'}
            onChange={(v) => updateSettings({ lyricsBackground: v })}
            options={LYRICS_BACKGROUNDS}
          />
        </Row>
        <Row label="Player style">
          <Segmented<PlayerStyle>
            value={s.playerStyle}
            onChange={(v) => updateSettings({ playerStyle: v })}
            options={[
              { value: 'vinyl', label: 'Vinyl' },
              { value: 'classic', label: 'Classic' },
            ]}
          />
        </Row>
        <div className="setting-row column">
          <div>Colour</div>
          <div className="swatches">
            {ACCENTS.map((c) => (
              <button
                key={c}
                className={`swatch ${c === s.accent ? 'active' : ''}`}
                style={{ background: c }}
                aria-label={`Colour ${c}`}
                onClick={() => updateSettings({ accent: c })}
              />
            ))}
          </div>
        </div>
        <Row label="Tint the whole app" hint="Every screen takes on a little of your colour.">
          <Toggle label="Tint the whole app" checked={s.tintBackground} onChange={(v) => updateSettings({ tintBackground: v })} />
        </Row>
        <Row label="Artwork glow at the top of pages" hint="A soft glow from the playing song's cover shows through the glass.">
          <Toggle label="Artwork colours behind the app" checked={s.ambientArtwork} onChange={(v) => updateSettings({ ambientArtwork: v })} />
        </Row>
      </section>

      {/* its proxy only goes into WebView2 (src-tauri/src/lib.rs) */}
      {isWindowsApp() && <ConnectionSection />}

      <section className="settings-section">
        <h2 className="section-title">Playback</h2>
        <Row label="Autoplay" hint="When the queue ends, keep playing songs from your library.">
          <Toggle label="Autoplay" checked={s.autoplay} onChange={(v) => updateSettings({ autoplay: v })} />
        </Row>
        <Row label="Download liked songs" hint="Tapping ♥ also saves the song on this device for offline listening.">
          <Toggle label="Download liked songs" checked={s.autoDownloadLiked} onChange={(v) => updateSettings({ autoDownloadLiked: v })} />
        </Row>
        <Row label="Equalizer" hint={s.eqEnabled ? `On · ${s.eqPresetName}` : 'Off'} onClick={() => navigate('/settings/eq')}>
          <IconChevronRight />
        </Row>
        {outputSupported && <OutputRow />}
      </section>

      <SourcesSection />

      <section className="settings-section">
        <h2 className="section-title">Connections (playlist import)</h2>
        <label className="field">
          <span>Spotify Client ID</span>
          <input value={s.spotifyClientId} placeholder="From developer.spotify.com/dashboard" onChange={(e) => updateSettings({ spotifyClientId: e.target.value.trim() })} />
        </label>
        <div className="dim small">
          Redirect URI to add in your Spotify app: <code className="selectable">{spotifyRedirectUri()}</code>
          {location.hostname === 'localhost' && ' Spotify rejects “localhost”, so open the app via http://127.0.0.1 instead.'}
        </div>
        {spotifyConnected() && (
          <button className="link-btn" onClick={() => (spotifyLogout(), toast('Disconnected from Spotify'))}>
            Disconnect Spotify
          </button>
        )}
        <label className="field">
          <span>YouTube Data API key</span>
          <input type="password" value={s.youtubeApiKey} placeholder="Google Cloud → YouTube Data API v3" onChange={(e) => updateSettings({ youtubeApiKey: e.target.value.trim() })} />
        </label>
        <Row label="Look for missing songs again" onClick={() => void rematchMissing().then((n) => toast(n ? `Found ${n} songs` : 'No new matches'))}>
          <IconRefresh size={18} />
        </Row>
      </section>

      <StorageSection />

      <section className="settings-section">
        <h2 className="section-title">About</h2>
        <Row label="tune" hint={`Version ${APP_VERSION}. Offline-first music player. Lyrics by LRCLIB.`} />
        {isNativeApp() && (
          <Row label="Check for updates" hint="Updates come from the app's GitHub releases" onClick={() => void checkForUpdates(true)}>
            <IconRefresh size={18} />
          </Row>
        )}
      </section>
    </div>
  );
}

/** Speakers / headphones the app plays on, picked here instead of in Windows' sound settings. */
function OutputRow() {
  const name = useOutputName();
  return (
    <Row label="Audio output" hint={name} onClick={openOutputPicker}>
      <IconChevronRight />
    </Row>
  );
}

/* ───────────────────────── equalizer ───────────────────────── */

function EqCurve({ gains }: { gains: number[] }) {
  const w = 300;
  const h = 90;
  const pts = gains.map((g, i) => [(i / (gains.length - 1)) * w, h / 2 - (g / EQ_LIMIT) * (h / 2 - 6)] as const);
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += ` C ${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;
  }
  return (
    <svg className="eq-curve" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <line x1="0" x2={w} y1={h / 2} y2={h / 2} className="eq-zero" />
      <path d={`${d} L ${w} ${h} L 0 ${h} Z`} className="eq-fill" />
      <path d={d} className="eq-line" />
    </svg>
  );
}

export function EqualizerPage() {
  const s = useStore(settingsStore);
  const presets = [...EQ_PRESETS, ...s.eqCustomPresets];
  const setGain = (i: number, v: number) => {
    const gains = [...s.eqGains];
    gains[i] = v;
    updateSettings({ eqGains: gains, eqPresetName: 'Custom' });
  };

  return (
    <div className="page">
      <PageHeader title="Equalizer" back actions={<Toggle label="Equalizer on" checked={s.eqEnabled} onChange={(v) => updateSettings({ eqEnabled: v })} />} />
      {isIOS() && (
        <div className="banner">
          On iPhone/iPad the equalizer can stop music when the app is in the background. Leave it off if you listen with the screen locked.
        </div>
      )}
      <p className="eq-note">
        Works on your own files and downloaded songs. YouTube streams don't let the browser process their sound, so
        they play as they are: download a song to hear it with the EQ.
      </p>
      <div className={`eq-panel ${s.eqEnabled ? '' : 'disabled'}`}>
        <EqCurve gains={s.eqGains} />
        <div className="eq-sliders">
          {EQ_BANDS.map((f, i) => (
            <div key={f} className="eq-band">
              <span className="eq-value">{s.eqGains[i] > 0 ? '+' : ''}{s.eqGains[i]}</span>
              <input
                type="range"
                className="vertical"
                min={-EQ_LIMIT}
                max={EQ_LIMIT}
                step={1}
                value={s.eqGains[i]}
                aria-label={`${f} Hz`}
                onChange={(e) => setGain(i, Number(e.target.value))}
              />
              <span className="eq-freq">{f >= 1000 ? `${f / 1000}k` : f}</span>
            </div>
          ))}
        </div>
      </div>
      <h2 className="section-title">Presets</h2>
      <div className="chips">
        {presets.map((p) => (
          <button
            key={p.name}
            className={`chip ${s.eqPresetName === p.name ? 'active' : ''}`}
            onClick={() => updateSettings({ eqGains: [...p.gains], eqPresetName: p.name, eqEnabled: true })}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="toolbar">
        <button
          className="btn small"
          onClick={() => {
            const name = prompt('Name this preset')?.trim();
            if (!name) return;
            const others = s.eqCustomPresets.filter((p) => p.name !== name);
            updateSettings({ eqCustomPresets: [...others, { name, gains: [...s.eqGains] }], eqPresetName: name });
          }}
        >
          <IconPlus size={16} /> Save as preset
        </button>
        {s.eqCustomPresets.some((p) => p.name === s.eqPresetName) && (
          <button
            className="btn small danger"
            onClick={() => updateSettings({ eqCustomPresets: s.eqCustomPresets.filter((p) => p.name !== s.eqPresetName), eqPresetName: 'Custom' })}
          >
            <IconTrash size={16} /> Delete preset
          </button>
        )}
        <button className="btn small" onClick={() => updateSettings({ eqGains: [...EQ_PRESETS[0].gains], eqPresetName: 'Flat' })}>
          Reset
        </button>
      </div>
    </div>
  );
}
