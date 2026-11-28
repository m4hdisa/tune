import { settingsStore } from './settings';

function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mix(a: string, b: string, t: number) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = A.map((v, i) => Math.round(v * (1 - t) + B[i] * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const systemDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;

/**
 * Writes the theme into CSS variables on <html>. Palette follows the iOS
 * system colours (label / secondary label / grouped backgrounds / separator);
 * "glass" variables drive the translucent materials.
 */
export function applyTheme() {
  const s = settingsStore.get();
  const dark = s.themeMode === 'dark' || (s.themeMode === 'system' && systemDark());
  const accent = s.accent;
  const root = document.documentElement;

  const base = dark ? '#0b0b0c' : '#f2f2f7'; // off-black, never pure #000
  const bg = s.tintBackground ? mix(base, accent, dark ? 0.1 : 0.08) : base;

  // Accent must stay readable: white accent in light mode becomes black, etc.
  let accentText = accent;
  if (!dark && luminance(accent) > 0.45) accentText = luminance(accent) > 0.9 ? '#000000' : mix(accent, '#000000', 0.45);
  if (dark && luminance(accent) < 0.04) accentText = mix(accent, '#ffffff', 0.5);
  const accentFill = !dark && luminance(accent) > 0.9 ? '#000000' : accent;

  // iOS system palette (label / secondaryLabel / tertiaryLabel / separator / fills),
  // plus the glass material values. Off-black and off-white, never pure.
  const vars: Record<string, string> = dark
    ? {
        '--bg': bg,
        '--bg-elev': '#161618',
        '--bg-elev-2': '#232326',
        '--fg': '#f5f5f7',
        '--fg-dim': 'rgba(235,235,245,.62)',
        '--fg-faint': 'rgba(235,235,245,.34)',
        '--separator': 'rgba(84,84,88,.5)',
        '--fill': 'rgba(120,120,128,.2)',
        '--fill-strong': 'rgba(120,120,128,.34)',
        '--group': 'rgba(255,255,255,.055)',
        '--glass': 'rgba(34,34,38,.5)',
        '--glass-strong': 'rgba(30,30,34,.72)',
        '--glass-edge': 'rgba(255,255,255,.12)',
        '--glass-hi': 'rgba(255,255,255,.2)',
        '--shadow': '0 16px 44px rgba(0,0,0,.5)',
        '--shadow-sm': '0 6px 18px rgba(0,0,0,.35)',
      }
    : {
        '--bg': s.tintBackground ? bg : '#f2f2f7',
        '--bg-elev': '#ffffff',
        '--bg-elev-2': '#f6f6f9',
        '--fg': '#111114',
        '--fg-dim': 'rgba(60,60,67,.64)',
        '--fg-faint': 'rgba(60,60,67,.36)',
        '--separator': 'rgba(60,60,67,.18)',
        '--fill': 'rgba(120,120,128,.12)',
        '--fill-strong': 'rgba(120,120,128,.2)',
        '--group': 'rgba(255,255,255,.82)',
        '--glass': 'rgba(255,255,255,.58)',
        '--glass-strong': 'rgba(252,252,254,.8)',
        '--glass-edge': 'rgba(255,255,255,.75)',
        '--glass-hi': 'rgba(255,255,255,.95)',
        '--shadow': '0 16px 44px rgba(17,17,20,.12)',
        '--shadow-sm': '0 6px 18px rgba(17,17,20,.08)',
      };
  Object.assign(vars, {
    '--accent': accentFill,
    '--accent-text': accentText,
    '--on-accent': luminance(accentFill) > 0.4 ? '#000000' : '#ffffff',
    // switches: the accent when it is a real colour, iOS green when the accent is white/black
    '--switch-on': luminance(accent) > 0.85 || luminance(accent) < 0.02 ? '#34c759' : accent,
    // soft accent wash for selected rows / pills
    '--accent-soft': `color-mix(in srgb, ${accentFill} ${dark ? 22 : 14}%, transparent)`,
  });

  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.colorScheme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

export function initTheme() {
  applyTheme();
  settingsStore.subscribe(applyTheme);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
}
