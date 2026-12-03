import { bestMatch } from '../lib/match';
import { detectKnownArtist, TOP_PERSIAN_ARTISTS } from '../lib/persian';
import type { Track } from '../lib/types';
import type { SourceKindInfo } from './types';

/**
 * Internet Archive (archive.org) audio: public-domain recordings, netlabels,
 * live concerts, and user uploads (including a lot of classic Persian music).
 * Free, no key, CORS enabled. Search returns "items" (albums / uploads); each
 * item's MP3 files become tracks.
 */

const SEARCH = 'https://archive.org/advancedsearch.php';
const META = 'https://archive.org/metadata';

interface ArchiveDoc {
  identifier: string;
  title?: string;
  creator?: string | string[];
  downloads?: number;
}

interface ArchiveFile {
  name: string;
  format?: string;
  title?: string;
  creator?: string;
  artist?: string;
  album?: string;
  length?: string;
  track?: string;
  source?: string;
}

/** Strips Lucene syntax so user text cannot break the query. */
const clean = (s: string) => s.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Uploader junk in titles: bitrates, "download song", underscores, site names. */
function tidy(s: string) {
  return s
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/_/g, ' ')
    .replace(/[([]\s*\d{2,3}\s*(?:kbps|kb|k)?\s*[)\]]/gi, '')
    .replace(/[([]?\s*wiki\s*song\s*\d*(?:\.[a-z]{2,3})?\.?\s*[)\]]?/gi, '')
    .replace(/^([^(]*)\)\s*$/, '$1')
    .replace(/\b\d{2,3}\s*kbps\b/gi, '')
    .replace(/دانلود\s*(?:آهنگ|اهنگ)?\s*(?:جدید)?/g, '')
    .replace(/\s*(?:www\.)?[a-z0-9-]+\.(?:com|ir|net|org)\b/gi, '')
    .replace(/[\s\-–_|]*\bw{3}\.\S+/gi, '')
    .replace(/^\d{1,3}[\s.)-]+/, '')
    .replace(/\s*[([]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–_.]+|[\s\-–_.([]+$/g, '')
    .trim();
}

/** "Googoosh - Do Mahi" → { artist, title } when the uploader left the artist empty. */
function splitArtistTitle(s: string): { artist?: string; title: string } {
  const parts = s.split(/\s*[-–—]\s+|\s+[-–—]\s*/);
  if (parts.length >= 2 && parts[0].length <= 40) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  return { title: s };
}

function parseLength(v: string | undefined) {
  if (!v) return undefined;
  if (v.includes(':')) return v.split(':').reduce((a, p) => a * 60 + Number(p), 0) || undefined;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Spoken-word uploads that turn up for singer names (e.g. "Sattar" inside a preacher's name). */
const NOT_MUSIC = /\b(quran|qur'?an|bayan|tafsir|khutba|sermon|lecture|audiobook|podcast|dua|narrat|read by)\b|قرآن|سخنرانی|تفسیر/i;

/** Words too generic to prove relevance on their own. */
const STOP_WORDS = new Set(['the', 'and', 'for', 'you', 'your', 'with', 'from', 'that', 'this', 'are', 'not', 'vol', 'track']);

/**
 * The archive query matches loosely across all metadata, so an unrelated talk
 * or audiobook that merely shares the word "to" turns up for "how to tie a
 * tie" (measured 2026-12-03) — keep an upload only when its title or creator
 * contains a real word from the query. No usable words → no filtering.
 */
function matchesQuery(q: string) {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  if (!words.length) return () => true;
  return (doc: ArchiveDoc) => {
    const hay = `${String(doc.title ?? '')} ${Array.isArray(doc.creator) ? doc.creator.join(' ') : (doc.creator ?? '')}`.toLowerCase();
    return words.some((w) => hay.includes(w));
  };
}

export const archiveSourceKind: SourceKindInfo = {
  kind: 'archive',
  label: 'Internet Archive',
  description: 'Public-domain music, netlabels, live concerts and classic Persian uploads from archive.org. Free, no key needed.',
  fields: [],
  factory: (config) => {
    const itemCache = new Map<string, Promise<Track[]>>();

    async function searchItems(q: string, rows: number, sort = 'downloads desc') {
      const params = new URLSearchParams({ q: `(${q}) AND mediatype:(audio) AND format:(VBR MP3)`, rows: String(rows), output: 'json' });
      ['identifier', 'title', 'creator', 'downloads'].forEach((f) => params.append('fl[]', f));
      params.append('sort[]', sort);
      const res = await fetch(`${SEARCH}?${params}`);
      if (!res.ok) throw new Error(`Internet Archive error ${res.status}`);
      return ((await res.json()).response?.docs ?? []) as ArchiveDoc[];
    }

    function itemTracks(doc: ArchiveDoc): Promise<Track[]> {
      const cached = itemCache.get(doc.identifier);
      if (cached) return cached;
      const p = (async () => {
        const res = await fetch(`${META}/${encodeURIComponent(doc.identifier)}`);
        if (!res.ok) return [];
        const meta = await res.json();
        const files: ArchiveFile[] = (meta.files ?? []).filter((f: ArchiveFile) => f.format === 'VBR MP3' || f.format === 'MP3');
        // A real cover uploaded with the item, if any. Archive's own thumbnail for audio
        // items is a generated waveform, so it is skipped (the app then looks the song up).
        const image = (meta.files ?? []).find(
          (f: ArchiveFile) =>
            f.source === 'original' &&
            /\.(jpe?g|png|webp|gif)$/i.test(f.name) &&
            !/__ia_thumb|spectrogram|waveform|_thumb\./i.test(f.name) &&
            /jpeg|png|image|gif/i.test(f.format ?? ''),
        ) as ArchiveFile | undefined;
        const cover = image
          ? `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${image.name.split('/').map(encodeURIComponent).join('/')}`
          : undefined;
        const itemTitle = tidy(String(meta.metadata?.title ?? doc.title ?? ''));
        const itemCreator = first(meta.metadata?.creator ?? doc.creator);
        const fromItem = splitArtistTitle(itemTitle);
        // popularity of the upload, shared by its files
        const popularity = Math.round((doc.downloads ?? (Number(meta.item?.downloads) || 0)) / Math.max(1, Math.min(files.length, 10)));
        return files
          .sort((a, b) => (Number(a.track) || 0) - (Number(b.track) || 0) || a.name.localeCompare(b.name))
          .slice(0, 40)
          .map<Track>((f) => {
            const rawTitle = tidy(f.title || f.name.split('/').pop() || f.name);
            const split = splitArtistTitle(rawTitle);
            const known = detectKnownArtist(rawTitle) ?? detectKnownArtist(itemTitle);
            const artist = f.creator || f.artist || itemCreator || split.artist || known || fromItem.artist || 'Unknown artist';
            let title = !f.creator && !f.artist && !itemCreator && split.artist ? split.title : rawTitle;
            // "Googoosh-Man Amadeam" → title "Man Amadeam" when the singer was only in the title
            if (known && artist === known && !split.artist) {
              const stripped = title.replace(new RegExp(`^${known.replace(/\s+/g, '[\\s_]+')}[\\s\\-–—_.,:|،*]*`, 'i'), '').trim();
              if (stripped) title = stripped;
            }
            // "Moein - Khoone Siavash" by Moein → "Khoone Siavash"
            const cleanArtist = tidy(artist);
            if (cleanArtist && title.toLowerCase().startsWith(`${cleanArtist.toLowerCase()} `)) {
              const rest = title.slice(cleanArtist.length).replace(/^\s*[-–—:|]\s*/, '').trim();
              if (rest && rest !== title.slice(cleanArtist.length).trim()) title = rest;
            }
            return {
              id: `${config.id}:${doc.identifier}/${f.name}`,
              sourceId: config.id,
              sourceTrackId: `${doc.identifier}/${f.name}`,
              title: title || rawTitle,
              artist: tidy(artist) || 'Unknown artist',
              album: f.album || itemTitle || undefined,
              duration: parseLength(f.length),
              artworkKey: cover,
              offline: false,
              addedAt: Date.now(),
              extra: { popularity },
            };
          });
      })().catch(() => []);
      itemCache.set(doc.identifier, p);
      return p;
    }

    /** Round-robin across items so one long album does not hide the rest. */
    function interleave(groups: Track[][], limit: number) {
      const out: Track[] = [];
      for (let i = 0; out.length < limit && groups.some((g) => g[i]); i++) for (const g of groups) if (g[i] && out.length < limit) out.push(g[i]);
      return out;
    }

    return {
      id: config.id,
      name: config.name,
      kind: 'archive',
      capabilities: { search: true, download: true },

      async search(query, limit = 30) {
        const q = clean(query);
        if (!q) return [];
        const docs = (await searchItems(q, 8)).filter(matchesQuery(q));
        const groups = (await Promise.all(docs.map(itemTracks))).map((g) => g.filter((t) => !NOT_MUSIC.test(`${t.title} ${t.album ?? ''}`)));
        return interleave(groups, limit);
      },

      async match(meta) {
        const title = clean(meta.title);
        const artist = clean(meta.artist);
        if (!title) return null;
        const docs = await searchItems(artist ? `title:(${title}) AND (creator:(${artist}) OR title:(${artist}))` : `title:(${title})`, 4);
        const groups = await Promise.all(docs.map(itemTracks));
        return bestMatch(meta, groups.flat());
      },

      async getStreamUrl(track) {
        const slash = track.sourceTrackId.indexOf('/');
        const id = track.sourceTrackId.slice(0, slash);
        const file = track.sourceTrackId.slice(slash + 1);
        return `https://archive.org/download/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`;
      },

      async browse() {
        const names = TOP_PERSIAN_ARTISTS.flatMap((a) => [`"${a.latin}"`, `"${a.fa}"`]).join(' OR ');
        const [persian, popular] = await Promise.allSettled([
          searchItems(`title:(${names})`, 14).then((docs) => Promise.all(docs.map(itemTracks))),
          searchItems('collection:(netlabels) OR collection:(etree)', 10, 'week desc').then((docs) => Promise.all(docs.map(itemTracks))),
        ]);
        return [
          {
            title: 'Persian classics',
            tracks:
              persian.status === 'fulfilled'
                ? persian.value
                    .map((g) => g[0])
                    .filter(Boolean)
                    // only songs by a known singer; drops lectures and other uploads that merely share a name
                    .filter((t) => !NOT_MUSIC.test(`${t.title} ${t.album ?? ''}`) && !!detectKnownArtist(`${t.artist} ${t.title} ${t.album ?? ''}`))
                : [],
          },
          { title: 'Popular on Internet Archive', tracks: popular.status === 'fulfilled' ? popular.value.map((g) => g[0]).filter(Boolean) : [] },
        ].filter((s) => s.tracks.length);
      },
    };
  },
};
