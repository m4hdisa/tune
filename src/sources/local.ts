import { allTracks } from '../lib/libraryState';
import { bestMatch, searchScore } from '../lib/match';
import { audioKey, playableMediaUrl } from '../lib/media';
import type { SourceKindInfo } from './types';

/**
 * Music files the user added from their device. The audio is copied into the
 * on-device media cache at import time, so these tracks are always offline.
 * Importing files lives in lib/library.ts (importLocalFiles).
 */
export const localSourceKind: SourceKindInfo = {
  kind: 'local',
  label: 'On this device',
  description: 'Music files you add from your phone or computer. Always available offline.',
  fields: [],
  builtin: true,
  factory: (config) => ({
    id: config.id,
    name: config.name,
    kind: 'local',
    capabilities: { search: true, download: false },

    async search(query, limit = 50) {
      return allTracks()
        .filter((t) => t.sourceId === config.id)
        .map((t) => [t, searchScore(query, t)] as const)
        .filter(([, s]) => s > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([t]) => t);
    },

    async match(meta) {
      return bestMatch(meta, allTracks().filter((t) => t.sourceId === config.id));
    },

    async getStreamUrl(track) {
      const url = await playableMediaUrl(audioKey(track.id));
      if (!url) throw new Error('The file for this song is no longer on this device.');
      return url;
    },
  }),
};
