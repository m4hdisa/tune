import { createStore, useStore } from './store';

/** Artists (YouTube channels) followed on this device, newest first. Live: every page and the sidebar follow it. */

export interface YtFollow {
  id: string;
  name: string;
  /** The artist's photo, when we had it at hand (kept so the sidebar can show it without a fetch). */
  thumb?: string;
}

const FOLLOWS_KEY = 'tune:yt-follows';

/** The page of a followed artist: SoundCloud follows are kept as `sc:<user id>`, YouTube ones as the channel id. */
export const followPath = (f: { id: string }) => (f.id.startsWith('sc:') ? `/sc/user/${f.id.slice(3)}` : `/yt/channel/${f.id}`);

/** One artist can come with two channel ids (their "- Topic" channel and their artist page): the name decides. */
const nameKey = (name: string) => followName(name).toLowerCase().replace(/\s+/g, ' ').trim();

/** "Hoomaan - Topic" → "Hoomaan": how a followed artist is shown. */
export const followName = (name: string) => name.replace(/\s*-\s*Topic$/i, '').trim();
const same = (f: YtFollow, a: { id: string; name: string }) => f.id === a.id || nameKey(f.name) === nameKey(a.name);

/** Keeps the first of each artist, filling in a photo from a later copy. */
function dedupe(list: YtFollow[]): YtFollow[] {
  const out: YtFollow[] = [];
  for (const f of list) {
    const i = out.findIndex((x) => same(x, f));
    if (i < 0) out.push(f);
    else if (!out[i].thumb && f.thumb) out[i] = { ...out[i], thumb: f.thumb };
  }
  return out;
}

function load(): YtFollow[] {
  try {
    const list = JSON.parse(localStorage.getItem(FOLLOWS_KEY) || '[]');
    return Array.isArray(list) ? dedupe(list.filter((f) => typeof f?.id === 'string' && typeof f?.name === 'string')) : [];
  } catch {
    return [];
  }
}

export const followsStore = createStore<YtFollow[]>(load());

function save(list: YtFollow[]) {
  const next = dedupe(list);
  followsStore.set(next);
  localStorage.setItem(FOLLOWS_KEY, JSON.stringify(next));
}

// another tab or window followed someone
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => e.key === FOLLOWS_KEY && followsStore.set(load()));
}

export function readFollows(): YtFollow[] {
  return followsStore.get();
}

export function useFollows(): YtFollow[] {
  return useStore(followsStore);
}

export function isFollowing(id: string, name = ''): boolean {
  return followsStore.get().some((f) => same(f, { id, name }));
}

/** For components: whether this artist (by channel id or name) is followed. */
export function useIsFollowing(id: string | null | undefined, name = ''): boolean {
  return useStore(followsStore, (list) => !!id && list.some((f) => same(f, { id, name })));
}

/** Add/remove the artist; returns the new state. New follows go first. */
export function toggleFollow(artist: YtFollow): boolean {
  const list = followsStore.get();
  const has = list.some((f) => same(f, artist));
  save(has ? list.filter((f) => !same(f, artist)) : [artist, ...list]);
  return !has;
}

/** Fill in a followed artist's photo or proper name once their page has loaded. */
export function refreshFollow(id: string, info: { name?: string; thumb?: string }) {
  const list = followsStore.get();
  const i = list.findIndex((f) => f.id === id);
  if (i < 0) return;
  const f = list[i];
  const name = info.name || f.name;
  const thumb = info.thumb || f.thumb;
  if (name === f.name && thumb === f.thumb) return;
  const next = [...list];
  next[i] = { ...f, name, thumb };
  save(next);
}
