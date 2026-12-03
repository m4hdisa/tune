import { CapacitorHttp } from '@capacitor/core';
import { isCapacitorApp } from '../../lib/platform';

/**
 * InnerTube request transport — everything runs on this device, no server of
 * ours in the middle.
 *
 * youtube.com only answers requests that carry `Origin: https://www.youtube.com`
 * or no Origin header at all (measured 2026-11: any other origin → 403), and it
 * never sends CORS headers for foreign origins. Two local ways around that:
 *
 *  - Native app (Capacitor): the HTTP call is made by the OS network stack,
 *    which sends no Origin header → plain 200.
 *  - Browser (PWA / Tauri): requests go through a hidden sandboxed iframe.
 *    Without `allow-same-origin` the iframe has an opaque origin, so the
 *    browser sends `Origin: null`, which youtube.com accepts and echoes back
 *    as `Access-Control-Allow-Origin: null`. The POST body travels as plain
 *    text so the browser never needs a CORS preflight (OPTIONS is refused).
 */

const BASE = 'https://www.youtube.com/youtubei/v1/';
const TIMEOUT_MS = 25000;

interface Reply {
  status: number;
  text: string;
}

interface Pending {
  resolve: (r: Reply) => void;
  reject: (e: Error) => void;
  timer: number;
}

let frame: HTMLIFrameElement | null = null;
let boot: Promise<void> | null = null;
let seq = 0;
const pending = new Map<string, Pending>();

/** The bridge page living inside the sandboxed iframe. */
const BRIDGE = `<!doctype html><html><body><script>
window.addEventListener('message', function (e) {
  var d = e.data;
  if (!d || d.__yt !== 1) return;
  fetch('https://www.youtube.com/youtubei/v1/' + d.path + '?prettyPrint=false', {
    method: 'POST',
    body: JSON.stringify(d.body)
  }).then(function (r) {
    return r.text().then(function (text) {
      parent.postMessage({ __yt: 1, id: d.id, status: r.status, text: text }, '*');
    });
  }).catch(function (err) {
    parent.postMessage({ __yt: 1, id: d.id, error: String(err) }, '*');
  });
});
</script></body></html>`;

function onBridgeMessage(e: MessageEvent) {
  const d = e.data as { __yt?: number; id?: string; status?: number; text?: string; error?: string };
  if (!d || d.__yt !== 1 || e.source !== frame?.contentWindow) return;
  const p = d.id ? pending.get(d.id) : undefined;
  if (!p) return;
  pending.delete(d.id!);
  clearTimeout(p.timer);
  if (typeof d.status === 'number') p.resolve({ status: d.status, text: d.text ?? '' });
  else p.reject(new Error(d.error || 'YouTube request failed'));
}

function ensureBridge(): Promise<void> {
  if (boot) return boot;
  boot = new Promise<void>((resolve, reject) => {
    const f = document.createElement('iframe');
    // no allow-same-origin → opaque origin → requests carry "Origin: null"
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('aria-hidden', 'true');
    f.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
    f.srcdoc = BRIDGE;
    f.onload = () => resolve();
    f.onerror = () => {
      boot = null;
      reject(new Error('YouTube bridge failed to load'));
    };
    window.addEventListener('message', onBridgeMessage);
    document.body.appendChild(f);
    frame = f;
  });
  return boot;
}

async function bridgeRequest(path: string, body: unknown): Promise<Reply> {
  await ensureBridge();
  const id = `yt${++seq}`;
  return new Promise<Reply>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error(`YouTube ${path} timed out`));
    }, TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    frame!.contentWindow!.postMessage({ __yt: 1, id, path, body }, '*');
  });
}

async function nativeRequest(path: string, body: unknown): Promise<Reply> {
  const res = await CapacitorHttp.request({
    url: `${BASE}${path}?prettyPrint=false`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    data: body,
    connectTimeout: TIMEOUT_MS,
    readTimeout: TIMEOUT_MS,
  });
  return { status: res.status, text: typeof res.data === 'string' ? res.data : JSON.stringify(res.data) };
}

/**
 * Download audio bytes natively (installed app only). The OS network stack
 * sends no Origin header, so googlevideo answers with the full body — there
 * is no other way: googlevideo never sends CORS headers, so a page's fetch()
 * can read nothing off it.
 */
export async function nativeGetBlob(url: string, onProgress?: (p: number) => void): Promise<Blob> {
  if (!isCapacitorApp()) throw new Error('Direct downloads need the installed app');
  const res = await CapacitorHttp.request({
    url,
    method: 'GET',
    responseType: 'blob',
    connectTimeout: 30000,
    readTimeout: 120000,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Download failed (${res.status})`);
  const data: unknown = res.data;
  if (data instanceof Blob) {
    onProgress?.(1);
    return data;
  }
  // Some platforms hand back base64 instead of a Blob.
  if (typeof data === 'string') {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    onProgress?.(1);
    return new Blob([bytes]);
  }
  throw new Error('Download failed (unexpected response)');
}

/** POST to an InnerTube endpoint (`search`, `player`, `browse`, …) and get parsed JSON back. */
export async function ytRequest<T = unknown>(path: string, body: unknown): Promise<T> {
  const reply = isCapacitorApp() ? await nativeRequest(path, body) : await bridgeRequest(path, body);
  if (reply.status < 200 || reply.status >= 300) throw new Error(`YouTube ${path} error (${reply.status})`);
  try {
    return JSON.parse(reply.text) as T;
  } catch {
    throw new Error(`YouTube ${path}: unreadable response`);
  }
}
