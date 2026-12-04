import { kvGet, kvSet } from './db';
import { createStore } from './store';
import type { Settings, SourceConfig } from './types';

export const ACCENTS = [
  '#ffffff', '#fa2d48', '#ff5c7a', '#ff7849', '#ffb020', '#f5d90a', '#a3e635', '#34d399', '#10b981', '#14b8a6',
  '#22d3ee', '#38bdf8', '#2563eb', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
  '#f43f5e', '#94a3b8', '#c8a27a',
];

const SETTINGS_VERSION = 12;

const DEFAULT_SOURCES: SourceConfig[] = [
  // first in the list = first in search results (rank.ts reads this order)
  { id: 'youtube', kind: 'youtube', name: 'YouTube', enabled: true, options: {} },
  // SoundCloud is on too (Persian rap and independent music, and YouTube's fallback); the rest are off
  // until switched on.
  // Songs already in the library keep playing from any of them either way.
  // second place: when YouTube will not play a song, the player looks for it here (player.ts)
  { id: 'soundcloud', kind: 'soundcloud', name: 'SoundCloud', enabled: true, options: {} },
  { id: 'local', kind: 'local', name: 'On this device', enabled: false, options: {} },
  { id: 'audius', kind: 'audius', name: 'Audius', enabled: false, options: {} },
  { id: 'archive', kind: 'archive', name: 'Internet Archive', enabled: false, options: {} },
];

export const DEFAULT_SETTINGS: Settings = {
  themeMode: 'dark',
  accent: '#ffffff',
  tintBackground: false,
  ambientArtwork: true,
  playerStyle: 'classic',
  glassStyle: 'classic',
  autoplay: true,
  autoDownloadLiked: true,
  eqEnabled: false,
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  eqPresetName: 'Flat',
  eqCustomPresets: [],
  sources: DEFAULT_SOURCES,
  spotifyClientId: '',
  youtubeApiKey: '',
};

export const settingsStore = createStore<Settings>(DEFAULT_SETTINGS);

export async function loadSettings() {
  const saved = await kvGet<Partial<Settings> & { version?: number }>('settings');
  if (!saved) return;
  let merged: Settings = { ...DEFAULT_SETTINGS, ...saved };
  if ((saved.version ?? 1) < 2) {
    // v2: free sources + glass redesign defaults
    const have = new Set(merged.sources.map((s) => s.id));
    const added = DEFAULT_SOURCES.filter((s) => !have.has(s.id));
    merged = {
      ...merged,
      sources: [...merged.sources.map((s) => (s.id === 'demo' ? { ...s, enabled: false } : s)), ...added],
      accent: '#ffffff',
      tintBackground: false,
      playerStyle: 'classic',
    };
  }
  // v3: the demo catalog of sample songs was removed
  merged = { ...merged, sources: merged.sources.filter((x) => x.id !== 'demo') };
  if ((saved.version ?? 1) < 4) {
    // v4: colour redesign. Artwork glow on; the plain white accent becomes rose (a picked colour is kept)
    merged = { ...merged, ambientArtwork: true, accent: merged.accent.toLowerCase() === '#ffffff' ? '#ff5c7a' : merged.accent };
  }
  if ((saved.version ?? 1) < 5 && ['#ff5c7a', '#ffffff'].includes(merged.accent.toLowerCase())) {
    // v5: default accent is blue (the rose from v4 was not wanted)
    merged = { ...merged, accent: '#2563eb' };
  }
  if ((saved.version ?? 1) < 6 && ['#2563eb', '#ff5c7a'].includes(merged.accent.toLowerCase())) {
    // v6: back to the monochrome look (white accent) by request
    merged = { ...merged, accent: '#ffffff' };
  }
  if ((saved.version ?? 1) < 7 && !merged.sources.some((s) => s.id === 'youtube')) {
    // v7: YouTube source — added at the top so it leads search results
    merged = { ...merged, sources: [...DEFAULT_SOURCES.filter((s) => s.id === 'youtube'), ...merged.sources] };
  }
  if ((saved.version ?? 1) < 8 && merged.accent.toLowerCase() === '#ffffff') {
    // v8: Apple Music look, red accent (a picked colour is kept)
    merged = { ...merged, accent: '#fa2d48' };
  }
  settingsStore.set(merged);
  if ((saved.version ?? 1) < 9) {
    // v9: only the first YouTube source stays on; the others become opt-in
    let firstYoutube = true;
    merged = {
      ...merged,
      sources: merged.sources.map((s) => {
        const keep = s.kind === 'youtube' && firstYoutube && s.enabled;
        if (s.kind === 'youtube' && s.enabled) firstYoutube = false;
        return { ...s, enabled: keep };
      }),
    };
  }
  // v10: internet radio stations are gone (the Radio tab is made of mixes now)
  merged = { ...merged, sources: merged.sources.filter((s) => s.kind !== 'radio') };
  if ((saved.version ?? 1) < 11 && !merged.sources.some((x) => x.kind === 'soundcloud')) {
    // v11: SoundCloud, right after the first YouTube source
    const sc = DEFAULT_SOURCES.find((x) => x.id === 'soundcloud')!;
    const at = merged.sources.findIndex((x) => x.kind === 'youtube') + 1;
    merged = { ...merged, sources: [...merged.sources.slice(0, at), sc, ...merged.sources.slice(at)] };
  }
  if ((saved.version ?? 1) < 12) {
    // v12: SoundCloud on by default (it was added switched off in v11)
    merged = { ...merged, sources: merged.sources.map((x) => (x.kind === 'soundcloud' ? { ...x, enabled: true } : x)) };
  }
  // the steps after the first set() above change `merged` too: hand the app the final version
  settingsStore.set(merged);
  if ((saved.version ?? 1) < SETTINGS_VERSION) void kvSet('settings', { ...merged, version: SETTINGS_VERSION });
}

export function updateSettings(patch: Partial<Settings>) {
  settingsStore.set((s) => ({ ...s, ...patch }));
  void kvSet('settings', { ...settingsStore.get(), version: SETTINGS_VERSION });
}
