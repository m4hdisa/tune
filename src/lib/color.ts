import { useEffect, useState } from 'react';

/**
 * The colour a cover is "about": the most common colour in it, preferring vivid ones over greys,
 * near-black and near-white. Worked out on a 32×32 copy of the image, on the device.
 * Images that refuse to be read (no CORS) give null and the page keeps its normal background.
 */

export interface CoverTint {
  /** Darker version for dark mode backgrounds. */
  dark: string;
  /** Pale version for light mode backgrounds. */
  light: string;
}

const memo = new Map<string, Promise<CoverTint | null>>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('blob:') && !src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function measure(src: string): Promise<CoverTint | null> {
  const img = await loadImage(src);
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  // buckets of similar colours (4 bits a channel); each pixel votes, vivid mid-tones vote louder
  const buckets = new Map<number, { n: number; w: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [, s, l] = rgbToHsl(r, g, b);
    const weight = 0.15 + s * (1 - Math.abs(l - 0.5) * 1.6);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bk = buckets.get(key) ?? { n: 0, w: 0, r: 0, g: 0, b: 0 };
    bk.n++;
    bk.w += Math.max(0.02, weight);
    bk.r += r;
    bk.g += g;
    bk.b += b;
    buckets.set(key, bk);
  }
  let best: { n: number; w: number; r: number; g: number; b: number } | null = null;
  for (const bk of buckets.values()) if (!best || bk.w > best.w) best = bk;
  if (!best) return null;
  const [h, s] = rgbToHsl(best.r / best.n, best.g / best.n, best.b / best.n);
  // a grey cover gives a grey page; a colourful one keeps its colour. Loud colours are taken down
  // further than calm ones, so a neon cover does not shout and a soft one does not turn muddy.
  const sat = Math.min(s, 0.7);
  const lightness = 0.4 - s * 0.13; // grey ≈ 40%, fully vivid ≈ 27%
  return { dark: hsl(h, sat, lightness), light: hsl(h, Math.min(sat, 0.5), 0.88) };
}

/* ───────────── palette: a few distinct colours of a cover, for the animated lyrics background ───────────── */

const paletteMemo = new Map<string, Promise<string[] | null>>();

async function measurePalette(src: string): Promise<string[] | null> {
  const img = await loadImage(src);
  const size = 40;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const buckets = new Map<number, { w: number; r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const [, s, l] = rgbToHsl(r, g, b);
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bk = buckets.get(key) ?? { w: 0, r: 0, g: 0, b: 0, n: 0 };
    bk.w += 0.2 + s * (1 - Math.abs(l - 0.5) * 1.4);
    bk.r += r;
    bk.g += g;
    bk.b += b;
    bk.n++;
    buckets.set(key, bk);
  }
  const ranked = [...buckets.values()]
    .sort((a, b) => b.w - a.w)
    .map((bk) => rgbToHsl(bk.r / bk.n, bk.g / bk.n, bk.b / bk.n));
  // keep colours that are really different (hue, or lightness for greys)
  const picked: [number, number, number][] = [];
  for (const c of ranked) {
    const far = picked.every(([h, s, l]) => {
      const dh = Math.min(Math.abs(h - c[0]), 360 - Math.abs(h - c[0]));
      return (s > 0.15 && c[1] > 0.15 ? dh > 22 : true) && (dh > 22 || Math.abs(l - c[2]) > 0.18);
    });
    if (far) picked.push(c);
    if (picked.length === 5) break;
  }
  if (!picked.length) return null;
  while (picked.length < 5) {
    const [h, s, l] = picked[picked.length % Math.max(1, picked.length)];
    picked.push([(h + 18 * picked.length) % 360, s, Math.min(0.6, l + 0.08)]);
  }
  // rich but never glaring: white lyrics sit on top
  // colourful ones first; greys stay low so they read as shadow, not as a wash of fog
  picked.sort((a, b) => b[1] - a[1]);
  return picked.map(([h, s, l]) =>
    s < 0.12 ? hsl(h, s, Math.min(0.24, l * 0.7)) : hsl(h, Math.min(0.9, s * 1.25 + 0.08), Math.max(0.2, Math.min(0.42, l * 0.85))),
  );
}

export function coverPalette(src: string): Promise<string[] | null> {
  let p = paletteMemo.get(src);
  if (!p) {
    p = measurePalette(src).catch(() => null);
    paletteMemo.set(src, p);
  }
  return p;
}

export function useCoverPalette(src: string | null | undefined): string[] | null {
  const [state, setState] = useState<{ src: string; colors: string[] | null } | null>(null);
  useEffect(() => {
    if (!src) return;
    let alive = true;
    void coverPalette(src).then((colors) => alive && setState({ src, colors }));
    return () => {
      alive = false;
    };
  }, [src]);
  // keep the previous colours until the new ones are ready, so the background glides instead of flashing
  return state?.colors ?? null;
}

export function coverTint(src: string): Promise<CoverTint | null> {
  let p = memo.get(src);
  if (!p) {
    p = measure(src).catch(() => null);
    memo.set(src, p);
  }
  return p;
}

export function useCoverTint(src: string | null | undefined): CoverTint | null {
  const [tint, setTint] = useState<{ src: string; tint: CoverTint | null } | null>(null);
  useEffect(() => {
    if (!src) return;
    let alive = true;
    void coverTint(src).then((t) => alive && setTint({ src, tint: t }));
    return () => {
      alive = false;
    };
  }, [src]);
  return tint && tint.src === src ? tint.tint : null;
}
