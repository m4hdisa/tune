/**
 * Liquid glass refraction (web approximation of Apple's Liquid Glass).
 *
 * A displacement map is drawn for each glass element: inside a bezel along the
 * rounded edge, pixels point inwards along the surface normal, with a convex
 * profile, so whatever is behind the glass bends at the edges like through a
 * lens. The map feeds an SVG feDisplacementMap used as the element's
 * backdrop-filter, in three slightly different strengths per colour channel
 * for a touch of chromatic aberration.
 *
 * Only Chromium supports SVG filters in backdrop-filter (Chrome, Edge, the
 * Windows app's WebView2 and Android WebView). Safari and Firefox keep the CSS
 * frosted glass from styles.css.
 */
import { useCallback, useRef } from 'react';

export interface GlassOptions {
  /** corner radius in px; 'auto' reads it from CSS */
  radius?: number | 'auto';
  /** width of the curved edge in px */
  bezel?: number;
  /** maximum displacement in px */
  strength?: number;
  /** frost (gaussian blur) in px */
  frost?: number;
  /** colour saturation boost */
  saturate?: number;
}

const supported = (() => {
  if (typeof CSS === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const chromium = /Chrome\/|Chromium\/|Edg\//.test(ua) && !/Firefox\//.test(ua);
  return chromium && CSS.supports('backdrop-filter', 'url(#x)');
})();

let defs: SVGDefsElement | null = null;
function svgDefs() {
  if (defs) return defs;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  svg.style.pointerEvents = 'none';
  defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

/** Signed distance from (px, py) to a w×h rounded rectangle (negative inside). */
function sdRoundRect(px: number, py: number, w: number, h: number, r: number) {
  const qx = Math.abs(px - w / 2) - (w / 2 - r);
  const qy = Math.abs(py - h / 2) - (h / 2 - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(ox, oy) - r;
}

const mapCache = new Map<string, string>();

/** RGBA displacement map: R = x shift, G = y shift, 128 = none. */
function displacementMap(w: number, h: number, r: number, bezel: number) {
  const key = `${w}x${h}r${r}b${bezel}`;
  const hit = mapCache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 128;
    d[i + 1] = 128;
    d[i + 2] = 128;
    d[i + 3] = 255;
  }
  const rr = Math.min(r, w / 2, h / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const sd = sdRoundRect(px, py, w, h, rr);
      const depth = -sd; // 0 at the edge, grows inwards
      if (depth < 0 || depth > bezel) continue;
      // surface normal from the distance-field gradient (points outwards)
      const nx = sdRoundRect(px + 1, py, w, h, rr) - sdRoundRect(px - 1, py, w, h, rr);
      const ny = sdRoundRect(px, py + 1, w, h, rr) - sdRoundRect(px, py - 1, w, h, rr);
      const len = Math.hypot(nx, ny) || 1;
      // convex lens profile: strongest bend right at the rim
      const t = 1 - depth / bezel;
      const m = t * t * (3 - 2 * t);
      const o = (y * w + x) * 4;
      d[o] = 128 - (nx / len) * m * 127;
      d[o + 1] = 128 - (ny / len) * m * 127;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  if (mapCache.size > 24) mapCache.clear();
  mapCache.set(key, url);
  return url;
}

let counter = 0;

function buildFilter(id: string, w: number, h: number, o: Required<Omit<GlassOptions, 'radius'>> & { radius: number }) {
  const href = displacementMap(w, h, o.radius, o.bezel);
  const s = o.strength;
  const channel = (name: string, scale: number, matrix: string) => `
    <feDisplacementMap in="frost" in2="map" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d${name}"/>
    <feColorMatrix in="d${name}" type="matrix" values="${matrix}" result="${name}"/>`;
  return `
  <filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceGraphic" stdDeviation="${o.frost}" result="frost"/>
    <feImage href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>
    ${channel('r', s, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0')}
    ${channel('g', s * 0.93, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0')}
    ${channel('b', s * 0.86, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0')}
    <feBlend in="r" in2="g" mode="screen" result="rg"/>
    <feBlend in="rg" in2="b" mode="screen" result="rgb"/>
    <feColorMatrix in="rgb" type="saturate" values="${o.saturate}"/>
  </filter>`;
}

/**
 * Ref callback that turns an element into refracting liquid glass where supported.
 * The filter follows the element's size; nothing happens in unsupported browsers.
 */
export function useLiquidGlass<T extends HTMLElement>(options: GlassOptions = {}) {
  const cleanup = useRef<(() => void) | null>(null);
  const opts = useRef(options);
  opts.current = options;

  return useCallback((el: T | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!el || !supported) return;

    const id = `lg-${++counter}`;
    const holder = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svgDefs().appendChild(holder);
    let lastKey = '';
    let frame = 0;

    const apply = () => {
      frame = 0;
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      if (w < 8 || h < 8) return;
      const o = opts.current;
      const radius = o.radius === 'auto' || o.radius === undefined ? parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 : o.radius;
      const full = {
        radius,
        bezel: o.bezel ?? Math.min(24, Math.min(w, h) / 2.5),
        strength: o.strength ?? 34,
        frost: o.frost ?? 2,
        saturate: o.saturate ?? 1.7,
      };
      const key = JSON.stringify([w, h, full]);
      if (key === lastKey) return;
      lastKey = key;
      holder.innerHTML = buildFilter(id, w, h, full);
      const value = `url(#${id})`;
      el.style.setProperty('backdrop-filter', value);
      el.style.setProperty('-webkit-backdrop-filter', value);
      el.classList.add('refracting');
    };

    const ro = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(apply);
    });
    ro.observe(el);
    apply();

    cleanup.current = () => {
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      holder.remove();
      el.style.removeProperty('backdrop-filter');
      el.style.removeProperty('-webkit-backdrop-filter');
      el.classList.remove('refracting');
    };
  }, []);
}
