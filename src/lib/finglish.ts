/**
 * Persian-script searches → the Latin ("Finglish") spellings uploads actually use.
 *
 * Most Persian songs on Audius and Internet Archive are titled in Finglish
 * ("Behet Ghol Midam"), so a search typed in Persian («بهت قول میدم») finds nothing
 * there. Persian has no written short vowels, so guessing the spelling by rule is
 * unreliable; instead we ask Apple's free iTunes Search API, which understands
 * Persian queries and answers with the catalogue's Latin titles. Cached per query.
 */
import { kvGet, kvSet } from './db';
import { hasPersian, normalizePersian } from './persian';

interface ItunesSong {
  trackName?: string;
  artistName?: string;
}

const memory = new Map<string, Promise<string[]>>();

/** "Behet Ghol Midam (Live Version) - Single" → "Behet Ghol Midam" */
const cleanTitle = (s: string) =>
  s
    .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
    .replace(/\s+-\s+(single|ep)$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

async function fetchSpellings(query: string): Promise<string[]> {
  const res = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: query, media: 'music', entity: 'song', limit: '10' })}`);
  if (!res.ok) throw new Error(`iTunes ${res.status}`);
  const { results = [] } = (await res.json()) as { results?: ItunesSong[] };
  const out: string[] = [];
  const seen = new Set<string>();
  // iTunes also returns loosely related songs; a real spelling of the query has about as many words
  const words = query.split(/\s+/).filter(Boolean).length;
  for (const r of results) {
    const title = cleanTitle(r.trackName ?? '');
    // only Latin spellings help; Persian-script titles are already covered by the original query
    if (!title || hasPersian(title) || title.length < 3) continue;
    if (Math.abs(title.split(/\s+/).length - words) > 1) continue;
    const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(title);
    if (out.length === 2) break;
  }
  return out;
}

/** Latin spellings for a Persian-script query (at most two), or [] for anything else. */
export function finglishSpellings(query: string): Promise<string[]> {
  const q = normalizePersian(query).trim();
  if (!q || !hasPersian(q) || !navigator.onLine) return Promise.resolve([]);
  const cached = memory.get(q);
  if (cached) return cached;
  const key = `fing2:${q}`;
  const p = (async () => {
    const stored = await kvGet<{ list: string[]; at: number }>(key);
    if (stored && Date.now() - stored.at < 30 * 864e5) return stored.list;
    try {
      const list = await fetchSpellings(q);
      await kvSet(key, { list, at: Date.now() });
      return list;
    } catch {
      return [];
    }
  })();
  memory.set(q, p);
  return p;
}
