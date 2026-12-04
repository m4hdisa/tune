import { settingsStore } from '../lib/settings';
import type { SourceConfig } from '../lib/types';
import { archiveSourceKind } from './archive';
import { audiusSourceKind } from './audius';
import { catalogSourceKind } from './catalog';
import { jamendoSourceKind } from './jamendo';
import { localSourceKind } from './local';
import { soundcloudSourceKind } from './soundcloud';
import type { MusicSource, SourceKindInfo } from './types';
import { youtubeSourceKind } from './youtube';
// import { templateSourceKind } from './template';

/**
 * Every kind of source the app knows. Add yours here.
 * (templateSourceKind is left out on purpose: it does nothing until implemented.)
 */
export const SOURCE_KINDS: SourceKindInfo[] = [
  youtubeSourceKind,
  soundcloudSourceKind,
  localSourceKind,
  audiusSourceKind,
  archiveSourceKind,
  jamendoSourceKind,
  catalogSourceKind,
  // templateSourceKind,
];

const instances = new Map<string, { config: SourceConfig; source: MusicSource }>();

function build(config: SourceConfig): MusicSource | null {
  const cached = instances.get(config.id);
  if (cached && JSON.stringify(cached.config) === JSON.stringify(config)) return cached.source;
  const kind = SOURCE_KINDS.find((k) => k.kind === config.kind);
  if (!kind) return null;
  const source = kind.factory(config);
  instances.set(config.id, { config, source });
  return source;
}

/** Enabled sources in priority order (the order in Settings). */
export function getSources(): MusicSource[] {
  return settingsStore
    .get()
    .sources.filter((c) => c.enabled)
    .map(build)
    .filter((s): s is MusicSource => !!s);
}

export function getSource(id: string): MusicSource | undefined {
  const config = settingsStore.get().sources.find((c) => c.id === id);
  return config ? build(config) ?? undefined : undefined;
}
