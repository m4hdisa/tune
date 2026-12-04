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

/** WCAG contrast ratio between two hex colours. */
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a: string, b: string, t: number) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = A.map((v, i) => Math.round(v * (1 - t) + B[i] * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const systemDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;

/**
 * Writes the theme into CSS variables on <html>: Apple system greys in three
 * surface steps, WCAG-checked text colours, one accent (Apple Music red by
 * default), and the liquid glass used by the sidebar, bars and sheets.
 */
export function applyTheme() {
  const s = settingsStore.get();
  const dark = s.themeMode === 'dark' || (s.themeMode === 'system' && systemDark());
  const accent = s.accent;
  const root = document.documentElement;

  // Apple system colours (iOS / macOS dark + light), text checked against --bg:
  //   dark  bg pure black like Apple Music · fg #fff 21:1 · fg-dim #98989f 7.4:1 · fg-faint #6e6e73 4:1 (decoration only)
  //   light bg white · fg #000 21:1 · fg-dim #6c6c70 5.1:1 · fg-faint #8e8e93 3.3:1 (decoration only)
  const base = dark ? '#000000' : '#ffffff';
  // Tint only with a real colour: white / black accents would just grey the background out.
  const neutralAccent = luminance(accent) > 0.85 || luminance(accent) < 0.02;
  const bg = s.tintBackground && !neutralAccent ? mix(base, accent, dark ? 0.06 : 0.04) : base;

  // Accent: fill for buttons/selection; text version nudged until it reads at 4.5:1 or better.
  const accentFill = !dark && luminance(accent) > 0.9 ? '#000000' : dark && luminance(accent) < 0.02 ? '#ffffff' : accent;
  let accentText = accentFill;
  for (let i = 1; i <= 10 && contrast(accentText, base) < 4.5; i++) accentText = mix(accentFill, dark ? '#ffffff' : '#000000', i * 0.1);
  // Apple puts white labels on its red: keep white while it stays readable for bold button text.
  const onAccent = contrast(accentFill, '#ffffff') >= 3.4 ? '#ffffff' : '#000000';
  // accent-coloured text on a white button (Play pill): a light accent would vanish, so darken it until it reads
  let onWhite = accentFill;
  for (let i = 1; i <= 10 && contrast(onWhite, '#ffffff') < 4.5; i++) onWhite = mix(accentFill, '#000000', i * 0.1);

  const vars: Record<string, string> = dark
    ? {
        '--bg': bg,
        '--surface': '#1c1c1e',
        '--surface-2': '#2c2c2e',
        '--surface-3': '#3a3a3c',
        '--line': 'rgba(84,84,88,.5)',
        '--line-strong': 'rgba(84,84,88,.85)',
        '--fg': '#ffffff',
        '--fg-dim': '#98989f',
        '--fg-faint': '#6e6e73',
        '--fill': 'rgba(118,118,128,.24)',
        '--fill-strong': 'rgba(118,118,128,.36)',
        '--shadow': '0 18px 50px rgba(0,0,0,.5)',
        '--shadow-sm': '0 4px 14px rgba(0,0,0,.4)',
        '--overlay': 'rgba(0,0,0,.5)',
        // Liquid glass: thin enough to carry the colour behind it, blurred enough to keep text clear
        '--glass': 'rgba(30,30,32,.58)',
        '--glass-strong': 'rgba(30,30,32,.8)',
        '--glass-edge': 'rgba(255,255,255,.13)',
        '--glass-shine': 'rgba(255,255,255,.16)',
      }
    : {
        '--bg': bg,
        '--surface': '#f2f2f7',
        '--surface-2': '#e5e5ea',
        '--surface-3': '#d1d1d6',
        '--line': 'rgba(60,60,67,.16)',
        '--line-strong': 'rgba(60,60,67,.29)',
        '--fg': '#000000',
        '--fg-dim': '#6c6c70',
        '--fg-faint': '#8e8e93',
        '--fill': 'rgba(118,118,128,.12)',
        '--fill-strong': 'rgba(118,118,128,.2)',
        '--shadow': '0 16px 40px rgba(0,0,0,.12)',
        '--shadow-sm': '0 4px 14px rgba(0,0,0,.08)',
        '--overlay': 'rgba(0,0,0,.3)',
        '--glass': 'rgba(255,255,255,.62)',
        '--glass-strong': 'rgba(255,255,255,.86)',
        '--glass-edge': 'rgba(0,0,0,.07)',
        '--glass-shine': 'rgba(255,255,255,.9)',
      };
  // older names still used around the stylesheet
  Object.assign(vars, {
    '--bg-elev': vars['--surface'],
    '--bg-elev-2': vars['--surface-2'],
    '--separator': vars['--line-strong'],
    '--group': vars['--surface'],
  });
  Object.assign(vars, {
    '--accent': accentFill,
    '--accent-text': accentText,
    '--on-accent': onAccent,
    '--accent-on-white': onWhite,
    // switches: the accent when it is a real colour, green when the accent is neutral
    '--switch-on': luminance(accent) > 0.85 || luminance(accent) < 0.02 ? '#30d158' : accent,
    '--accent-soft': `color-mix(in srgb, ${accentFill} ${dark ? 16 : 12}%, transparent)`,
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
