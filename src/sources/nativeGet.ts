import { CapacitorHttp } from '@capacitor/core';
import { isCapacitorApp, isTauriApp } from '../lib/platform';

export interface TextReply {
  status: number;
  body: string;
}

/**
 * GET a page or JSON from a site that sends no CORS headers (SoundCloud). The installed apps make the
 * request outside the web page: Android through the OS network stack, Windows from Rust (`http_get` in
 * src-tauri/src/lib.rs, which goes through the local "no VPN" proxy and only allows SoundCloud hosts).
 * In a plain browser it is an ordinary fetch, which such sites refuse.
 */
export async function nativeGet(url: string): Promise<TextReply> {
  if (isCapacitorApp()) {
    const res = await CapacitorHttp.get({ url, headers: { 'Accept-Language': 'en' }, connectTimeout: 20000, readTimeout: 20000 });
    return { status: res.status, body: typeof res.data === 'string' ? res.data : JSON.stringify(res.data) };
  }
  if (isTauriApp()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<TextReply>('http_get', { url });
  }
  if (import.meta.env.DEV) {
    // `npm run dev` only: the dev server does the request (vite.config.ts, devNativeGet)
    const res = await fetch(`/__native?${new URLSearchParams({ url })}`);
    return (await res.json()) as TextReply;
  }
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

/** Whether `nativeGet` can reach sites without CORS here (the installed apps can, a browser cannot; the dev server can). */
export const canGetWithoutCors = () => isCapacitorApp() || isTauriApp() || import.meta.env.DEV;
