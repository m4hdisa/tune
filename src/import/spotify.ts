import { settingsStore } from '../lib/settings';
import type { TrackMeta } from '../lib/types';

/**
 * Spotify playlist import (metadata only: title, artists, album, duration,
 * ISRC, cover). Uses the official Web API with the Authorization Code + PKCE
 * flow, which runs entirely in the browser: no client secret, no server.
 *
 * Setup (once): create an app at https://developer.spotify.com/dashboard,
 * add the Redirect URI shown in Settings, and paste the Client ID in Settings.
 * Spotify only accepts https:// redirect URIs, or http://127.0.0.1 for local
 * testing ("localhost" is rejected).
 */

const AUTH = 'https://accounts.spotify.com/authorize';
const TOKEN = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES = 'playlist-read-private playlist-read-collaborative user-library-read';
const TOKEN_KEY = 'evon:spotify-token';
const VERIFIER_KEY = 'evon:spotify-verifier';
const STATE_KEY = 'evon:spotify-state';

interface StoredToken {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  owner: string;
  total: number;
  image?: string;
}

export const spotifyRedirectUri = () => location.origin + location.pathname;

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

function randomString(len = 64) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return b64url(bytes).slice(0, len);
}

export async function spotifyLogin() {
  const clientId = settingsStore.get().spotifyClientId.trim();
  if (!clientId) throw new Error('Add your Spotify Client ID in Settings first.');
  if (!crypto.subtle) throw new Error('Spotify login needs a secure context (https or 127.0.0.1).');
  const verifier = randomString(64);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randomString(16);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: spotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES,
    state,
  });
  location.assign(`${AUTH}?${params}`);
}

function saveToken(json: { access_token: string; refresh_token?: string; expires_in: number }) {
  const prev = readToken();
  const token: StoredToken = {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? prev?.refresh_token,
    expires_at: Date.now() + (json.expires_in - 60) * 1000,
  };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
}

function readToken(): StoredToken | null {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
  } catch {
    return null;
  }
}

export const spotifyConnected = () => !!readToken();

export function spotifyLogout() {
  localStorage.removeItem(TOKEN_KEY);
}

/**
 * Call on app start: finishes the login if Spotify redirected back with ?code=.
 * Returns true when a login just completed.
 */
export async function handleSpotifyRedirect(): Promise<boolean> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  if (!code && !error) return false;
  const expected = sessionStorage.getItem(STATE_KEY);
  if (!expected || state !== expected) return false; // not our redirect
  history.replaceState(null, '', url.pathname + '#/import');
  if (error) throw new Error(`Spotify login cancelled (${error})`);
  const verifier = sessionStorage.getItem(VERIFIER_KEY) ?? '';
  sessionStorage.removeItem(VERIFIER_KEY);
  sessionStorage.removeItem(STATE_KEY);
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: spotifyRedirectUri(),
      client_id: settingsStore.get().spotifyClientId.trim(),
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error(`Spotify login failed (${res.status})`);
  saveToken(await res.json());
  return true;
}

async function accessToken(): Promise<string> {
  const token = readToken();
  if (!token) throw new Error('Not connected to Spotify');
  if (Date.now() < token.expires_at) return token.access_token;
  if (!token.refresh_token) throw new Error('Spotify session expired — connect again');
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: token.refresh_token,
      client_id: settingsStore.get().spotifyClientId.trim(),
    }),
  });
  if (!res.ok) {
    spotifyLogout();
    throw new Error('Spotify session expired — connect again');
  }
  saveToken(await res.json());
  return readToken()!.access_token;
}

async function api<T>(pathOrUrl: string): Promise<T> {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : API + pathOrUrl;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After') || '2');
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) {
      const err = new Error(`Spotify API error ${res.status}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    return res.json() as Promise<T>;
  }
  throw new Error('Spotify is rate limiting requests, try again in a minute');
}

interface Paging<T> {
  items: T[];
  next: string | null;
  total: number;
}

export async function listMyPlaylists(): Promise<SpotifyPlaylistSummary[]> {
  const out: SpotifyPlaylistSummary[] = [];
  let next: string | null = '/me/playlists?limit=50';
  while (next) {
    const page: Paging<any> = await api(next);
    for (const p of page.items) {
      if (!p) continue;
      out.push({
        id: p.id,
        name: p.name,
        owner: p.owner?.display_name ?? '',
        total: p.items?.total ?? p.tracks?.total ?? 0,
        image: p.images?.[0]?.url,
      });
    }
    next = page.next;
  }
  return out;
}

export function parseSpotifyPlaylistId(input: string): string | null {
  const s = input.trim();
  const m = /playlist[/:]([A-Za-z0-9]{10,})/.exec(s);
  if (m) return m[1];
  return /^[A-Za-z0-9]{16,}$/.test(s) ? s : null;
}

function toMeta(item: any): TrackMeta | null {
  // Newer API versions return the track under `item`, older under `track`.
  const t = item?.item ?? item?.track;
  if (!t || t.type === 'episode' || !t.name) return null;
  return {
    title: t.name,
    artist: (t.artists ?? []).map((a: any) => a.name).join(', '),
    album: t.album?.name,
    duration: t.duration_ms ? t.duration_ms / 1000 : undefined,
    isrc: t.external_ids?.isrc,
    artwork: t.album?.images?.[1]?.url ?? t.album?.images?.[0]?.url,
  };
}

async function readAllItems(firstUrl: string, onProgress?: (n: number, total: number) => void) {
  const metas: TrackMeta[] = [];
  let next: string | null = firstUrl;
  while (next) {
    const page: Paging<any> = await api(next);
    for (const it of page.items) {
      const m = toMeta(it);
      if (m) metas.push(m);
    }
    onProgress?.(metas.length, page.total);
    next = page.next;
  }
  return metas;
}

export async function fetchSpotifyPlaylist(id: string, onProgress?: (n: number, total: number) => void) {
  const info: any = await api(`/playlists/${id}?fields=name,description,images,owner(display_name)`);
  let metas: TrackMeta[];
  try {
    metas = await readAllItems(`/playlists/${id}/items?limit=50`, onProgress);
  } catch (err) {
    if ((err as { status?: number }).status !== 404) throw err;
    metas = await readAllItems(`/playlists/${id}/tracks?limit=50`, onProgress); // older endpoint name
  }
  return {
    name: info.name as string,
    description: (info.description as string) || undefined,
    coverUrl: info.images?.[0]?.url as string | undefined,
    tracks: metas,
  };
}

export async function fetchSpotifyLikedSongs(onProgress?: (n: number, total: number) => void) {
  return { name: 'Liked Songs (Spotify)', tracks: await readAllItems('/me/tracks?limit=50', onProgress) };
}
