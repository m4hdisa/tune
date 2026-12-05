import { getSource, getSources } from '../sources/registry';
import type { MusicSource } from '../sources/types';
import { kvGet, kvSet, recentHistory } from './db';
import { allTracks } from './libraryState';
import { normArtist, primaryArtist, type Genre, type Taste } from './taste';
import type { SearchEntity, Track } from './types';

/**
 * "Mixes": endless-feeling playlists made on the device from what this person
 * listens to. A mix is only a recipe (its seed songs) until it is played; then
 * it is built from the radios of those seeds (YouTube's, or SoundCloud's related
 * tracks for SoundCloud songs) and kept for the day, so the
 * same mix plays the same songs until tomorrow, or until its seeds change
 * (a new artist they started playing changes "Right Now" and "Your Mix" at once).
 */

export type MixKind = 'now' | 'daily' | 'artist' | 'discovery' | 'genre' | 'favourites';

export interface Mix {
  id: string;
  kind: MixKind;
  /** "Hoodadk4", "Discovery", "Persian Rap" — the card adds "Mix". */
  name: string;
  subtitle: string;
  /** Songs whose covers the card shows. */
  cover: Track[];
  seeds: Track[];
  /** Genre mixes start from a search instead of seeds. */
  query?: string;
}

const GENRE_NAME: Record<Genre, string> = {
  hiphop: 'Rap',
  pop: 'Pop',
  rock: 'Rock',
  electronic: 'Dance',
  latin: 'Latin',
  jazz: 'Jazz',
  traditional: 'Traditional',
  chill: 'Chill',
};

const names = (list: string[]) => (list.length > 2 ? `${list.slice(0, 2).join(', ')} and more` : list.join(' and '));

/** The mixes to offer, strongest first. Nothing is fetched here. */
export function mixesFor(taste: Taste, library: Track[]): Mix[] {
  const top = taste.artists.filter((a) => a.tracks.length);
  const focus = taste.focus.filter((a) => a.tracks.length);
  const out: Mix[] = [];
  // what they have been playing the last few days, when that is more than one song
  const now = taste.now.filter((a) => a.tracks.length);
  if (now.length && now.reduce((n, a) => n + a.tracks.length, 0) >= 2) {
    const seeds = now.slice(0, 4).flatMap((a) => a.tracks.slice(0, now.length === 1 ? 3 : 2)).slice(0, 5);
    out.push({
      id: 'now',
      kind: 'now',
      name: 'Right Now',
      subtitle: `Like ${names(now.slice(0, 3).map((a) => a.name))} lately`,
      cover: now.slice(0, 4).map((a) => a.tracks[0]),
      seeds,
    });
  }
  if (focus.length) {
    out.push({
      id: 'daily',
      kind: 'daily',
      name: 'Your',
      subtitle: names(focus.slice(0, 4).map((a) => a.name)),
      cover: focus.slice(0, 4).map((a) => a.tracks[0]),
      seeds: focus.slice(0, 4).map((a) => a.tracks[0]),
    });
  }
  if (top.length >= 2) {
    out.push({
      id: 'discovery',
      kind: 'discovery',
      name: 'Discovery',
      subtitle: `New to you, close to ${top[0].name}`,
      cover: top.slice(1, 5).map((a) => a.tracks[0]),
      seeds: top.slice(0, 5).map((a) => a.tracks[a.tracks.length > 1 ? 1 : 0]),
    });
  }
  // artist mixes: the right-now artists get one too, not only the long-term top five
  const artistMixes = [...focus.slice(0, 2), ...top].filter((a, i, l) => l.findIndex((x) => normArtist(x.name) === normArtist(a.name)) === i);
  for (const a of artistMixes.slice(0, 6)) {
    out.push({
      id: `artist:${normArtist(a.name)}`,
      kind: 'artist',
      name: a.name,
      subtitle: `${a.name} and similar artists`,
      cover: a.tracks.slice(0, 1),
      seeds: a.tracks.slice(0, 2),
    });
  }
  const g = taste.genres[0];
  if (g) {
    const persian = taste.persian >= 0.3;
    const label = `${persian ? 'Persian ' : ''}${GENRE_NAME[g]}`;
    out.push({
      id: `genre:${label.toLowerCase()}`,
      kind: 'genre',
      name: label,
      subtitle: `The ${label.toLowerCase()} you like, and more`,
      cover: top.slice(0, 1).map((a) => a.tracks[0]),
      seeds: [],
      query: `${persian ? 'persian ' : ''}${g === 'hiphop' ? 'rap' : GENRE_NAME[g].toLowerCase()} songs`,
    });
  }
  const loved = library.filter((t) => t.liked && !t.extra?.live);
  const favs = [...loved, ...top.flatMap((a) => a.tracks.slice(0, 3))];
  if (new Set(favs.map((t) => t.id)).size >= 6) {
    out.push({
      id: 'favourites',
      kind: 'favourites',
      name: 'Favourites',
      subtitle: 'New songs like the ones you love',
      cover: favs.slice(0, 1),
      seeds: favs,
    });
  }
  return out;
}

/* ───────────── building a mix when it is played ───────────── */

const songKey = (t: Track) => `${normArtist(t.artist)}|${t.title.toLowerCase().replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim()}`;

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Takes from each list in turn, skipping repeats and artists that already have `perArtist` songs. */
function interleave(lists: Track[][], { max = 50, perArtist = 4, skip }: { max?: number; perArtist?: number; skip?: (t: Track) => boolean } = {}) {
  const out: Track[] = [];
  const seen = new Set<string>();
  const perA = new Map<string, number>();
  const pos = lists.map(() => 0);
  for (let more = true; more && out.length < max; ) {
    more = false;
    lists.forEach((list, i) => {
      while (pos[i] < list.length && out.length < max) {
        const t = list[pos[i]++];
        more = true;
        const a = normArtist(primaryArtist(t.artist));
        if (seen.has(t.id) || seen.has(songKey(t)) || t.extra?.live || skip?.(t) || (perA.get(a) ?? 0) >= perArtist) continue;
        seen.add(t.id).add(songKey(t));
        perA.set(a, (perA.get(a) ?? 0) + 1);
        out.push(t);
        break;
      }
    });
  }
  return out;
}

/* ───────────── playlists that fit the taste (YouTube playlists) ───────────── */

export interface PlaylistShelf {
  title: string;
  playlists: SearchEntity[];
}

interface PlaylistShelves {
  signature: string;
  at: number;
  shelves: PlaylistShelf[];
}

const GENRE_WORD: Record<Genre, string> = {
  hiphop: 'rap',
  pop: 'pop',
  rock: 'rock',
  electronic: 'remix',
  latin: 'latin',
  jazz: 'jazz',
  traditional: 'traditional',
  chill: 'chill',
};

let playlistMemo: PlaylistShelves | null = null;
const PLAYLISTS_KEY = 'remix:playlists:v2';

/**
 * Shelves of YouTube playlists for this person: their genres (Persian ones when they listen to Persian),
 * their artists' best-of lists, and moods. Kept for 6 hours, or until the taste changes (not more than every 2 minutes).
 */
export async function playlistsFor(taste: Taste): Promise<PlaylistShelf[]> {
  const fresh = (d: PlaylistShelves | null | undefined) => {
    if (!d) return false;
    const age = Date.now() - d.at;
    return d.signature === taste.signature ? age < 6 * 3600_000 : age < 2 * 60_000;
  };
  if (fresh(playlistMemo)) return playlistMemo!.shelves;
  const saved = await kvGet<PlaylistShelves>(PLAYLISTS_KEY);
  if (fresh(saved)) {
    playlistMemo = saved!;
    return saved!.shelves;
  }
  const yt = getSources().find((s) => s.kind === 'youtube' && s.searchEntities);
  if (!yt) return saved?.shelves ?? [];

  const persian = taste.persian >= 0.3;
  const p = persian ? 'persian ' : '';
  const genres = taste.genres.slice(0, 2).map((g) => GENRE_WORD[g]);
  const forYou = [
    ...(genres.length ? genres.map((g) => `${p}${g} playlist`) : [`${p}hits playlist`]),
    `new ${p}${genres[0] ?? 'music'} ${new Date().getFullYear()}`,
    ...taste.focus.slice(0, 3).map((a) => `${a.name} best songs`),
  ];
  const moods = [`${p}chill songs`, `${p}workout ${genres[0] === 'rap' ? 'rap' : 'music'}`, `${p}party mix`, `${p}sad songs`, `${p}night drive`];

  const find = async (queries: string[], per: number) => {
    const lists = await Promise.all(queries.map((q) => yt.searchEntities!(q, 10).catch(() => [] as SearchEntity[])));
    const seen = new Set<string>();
    const out: SearchEntity[] = [];
    // a few from each search, in turn, so one search does not fill the shelf
    for (let round = 0; round < per; round++) {
      for (const list of lists) {
        const hit = list.filter((e) => e.kind === 'playlist' && !seen.has(e.path))[0];
        if (!hit) continue;
        seen.add(hit.path);
        out.push(hit);
      }
    }
    return out;
  };
  const [mine, mood] = await Promise.all([find(forYou, 3), find(moods, 2)]);
  const shelves: PlaylistShelf[] = [];
  if (mine.length >= 3) shelves.push({ title: 'Playlists For You', playlists: mine.slice(0, 16) });
  if (mood.length >= 3) shelves.push({ title: 'Moods & Moments', playlists: mood.slice(0, 12) });
  if (!shelves.length) return saved?.shelves ?? [];
  playlistMemo = { signature: taste.signature, at: Date.now(), shelves };
  void kvSet(PLAYLISTS_KEY, playlistMemo);
  return shelves;
}

const day = () => new Date().toDateString();
/** What the mix is made from: when this changes, the mix is made again. */
const seedKey = (mix: Mix) => mix.query ?? mix.seeds.map((t) => t.id).sort().join(',');
interface SavedMix {
  day: string;
  seeds?: string;
  tracks: Track[];
}
const memo = new Map<string, SavedMix>();
/** v2: mixes of new songs (at most one already heard); v1 mixed in a heard song every few tracks. */
const MIX_KEY = 'mix:v2:';

/** How many songs a mix may have that this person has already heard (history, library). */
const HEARD_PER_MIX = 1;

/** Songs they have heard (history) or liked: by id and by artist + title (other uploads of the same song count too). Songs only saved, e.g. a whole imported playlist, do not count. */
async function heardSongs(): Promise<(t: Track) => boolean> {
  const ids = new Set<string>();
  const keys = new Set<string>();
  const add = (t: Track | undefined) => {
    if (!t) return;
    ids.add(t.id);
    keys.add(songKey(t));
  };
  for (const h of await recentHistory(1500).catch(() => [])) add(h.track);
  for (const t of allTracks()) if (t.liked) add(t);
  return (t) => ids.has(t.id) || keys.has(songKey(t));
}

/** Songs like `t`: from its own source when that can tell (SoundCloud songs), else YouTube's radio. */
function relatedOf(t: Track): Promise<Track[]> {
  const own = getSource(t.sourceId);
  const src: MusicSource | undefined = own?.related ? own : (getSources().find((s) => s.kind === 'youtube' && s.related) ?? getSources().find((s) => s.related));
  return src?.related ? src.related(t).catch(() => [] as Track[]) : Promise.resolve([]);
}

/** The songs of a mix: the same all day and while its seeds stay the same. Throws when nothing could be found. */
export async function mixTracks(mix: Mix, taste: Taste): Promise<Track[]> {
  const key = `${MIX_KEY}${mix.id}`;
  const ok = (d: SavedMix | undefined): d is SavedMix => !!d && d.day === day() && d.seeds === seedKey(mix) && d.tracks.length > 0;
  const cached = memo.get(key);
  if (ok(cached)) return cached.tracks;
  const saved = await kvGet<SavedMix>(key);
  if (ok(saved)) {
    memo.set(key, saved);
    return saved.tracks;
  }

  if (!getSources().some((s) => s.related)) throw new Error('Turn on YouTube or SoundCloud in Settings → Sources to make mixes.');
  const heard = await heardSongs();
  // every mix is new music: what they already know is left out, and one familiar song (picked below)
  // opens it, so it is clear what it is built around
  const fresh = (lists: Track[][]) => lists.map((l) => l.filter((t) => !heard(t)));
  const anchor = (pool: Track[]) => shuffle(pool.filter((t) => !t.extra?.live)).slice(0, HEARD_PER_MIX);

  let tracks: Track[] = [];
  let opener: Track[] = [];
  if (mix.kind === 'genre' && mix.query) {
    const src = getSources().find((s) => s.kind === 'youtube') ?? getSources().find((s) => s.capabilities.search && s.related);
    const found = src ? await src.search(mix.query, 30).catch(() => [] as Track[]) : [];
    const radio = found[0] ? await relatedOf(found[0]) : [];
    tracks = interleave(fresh([shuffle(found), radio]), { max: 50, perArtist: 3 });
  } else {
    // favourites: the radios of a few of them (not all: dozens of radio requests at once set off YouTube's bot check)
    const seeds = mix.kind === 'favourites' ? shuffle(mix.seeds).slice(0, 5) : mix.seeds;
    const radios = fresh(await Promise.all(seeds.map(relatedOf)));
    const known = new Set(taste.artists.map((a) => normArtist(a.name)));
    if (mix.kind === 'discovery') {
      tracks = interleave(radios.map(shuffle), { max: 40, perArtist: 2, skip: (t) => known.has(normArtist(t.artist)) });
    } else if (mix.kind === 'artist') {
      // their radio: their own songs they have not heard yet come up now and then, among similar artists
      tracks = interleave(radios, { max: 50, perArtist: 5 });
      opener = anchor(mix.seeds.slice(0, 1));
    } else {
      tracks = interleave(radios.map((r) => shuffle(r.slice(0, 30))), { max: 50, perArtist: mix.kind === 'now' ? 4 : 3 });
      opener = anchor(mix.seeds);
    }
  }
  if (opener.length) tracks = [...opener, ...tracks.filter((t) => songKey(t) !== songKey(opener[0]))];
  if (!tracks.length) throw new Error("Couldn't make this mix right now. Check your connection and try again.");
  const entry: SavedMix = { day: day(), seeds: seedKey(mix), tracks };
  memo.set(key, entry);
  void kvSet(key, entry);
  return tracks;
}
