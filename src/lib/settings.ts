import { kvGet, kvSet } from './db';
import { createStore } from './store';
import type { Settings, SourceConfig } from './types';

export const ACCENTS = [
  '#ffffff', '#ff5c7a', '#ff7849', '#ffb020', '#f5d90a', '#a3e635', '#34d399', '#10b981', '#14b8a6',
  '#22d3ee', '#38bdf8', '#2563eb', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
  '#f43f5e', '#94a3b8', '#c8a27a',
];

const SETTINGS_VERSION = 7;

const DEFAULT_SOURCES: SourceConfig[] = [
  // first in the list = first in search results (rank.ts reads this order)
  { id: 'youtube', kind: 'youtube', name: 'YouTube', enabled: true, options: {} },
  { id: 'local', kind: 'local', name: 'On this device', enabled: true, options: {} },
  { id: 'audius', kind: 'audius', name: 'Audius', enabled: true, options: {} },
  { id: 'archive', kind: 'archive', name: 'Internet Archive', enabled: true, options: {} },
  { id: 'radio', kind: 'radio', name: 'Internet radio', enabled: true, options: {} },
];

export const DEFAULT_SETTINGS: Settings = {
  themeMode: 'dark',
  accent: '#ffffff',
  tintBackground: false,
  ambientArtwork: true,
  playerStyle: 'classic',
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
      accent: ACCENTS[0],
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
  settingsStore.set(merged);
  if ((saved.version ?? 1) < SETTINGS_VERSION) void kvSet('settings', { ...merged, version: SETTINGS_VERSION });
}

export function updateSettings(patch: Partial<Settings>) {
  settingsStore.set((s) => ({ ...s, ...patch }));
  void kvSet('settings', { ...settingsStore.get(), version: SETTINGS_VERSION });
}
