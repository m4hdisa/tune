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
 * Writes the theme into CSS variables on <html>: zinc neutrals in three
 * surface steps, WCAG-checked text colours, one accent, and the frosted
 * glass used by the sidebar, bars and sheets.
 */
export function applyTheme() {
  const s = settingsStore.get();
  const dark = s.themeMode === 'dark' || (s.themeMode === 'system' && systemDark());
  const accent = s.accent;
  const root = document.documentElement;

  // Zinc neutrals, layered surfaces, contrast-checked text (on --bg):
  //   dark  bg near-black so floating glass stands off it · fg #fff 21:1 · fg-dim #babac4 11:1 · fg-faint #8d8d98 6.5:1
  //   light fg #000 19:1 · fg-dim #45454d 9:1 · fg-faint #64646d 5.5:1
  const base = dark ? '#030304' : '#f3f3f6';
  // Tint only with a real colour: white / black accents would just grey the background out.
  const neutralAccent = luminance(accent) > 0.85 || luminance(accent) < 0.02;
  const bg = s.tintBackground && !neutralAccent ? mix(base, accent, dark ? 0.05 : 0.05) : base;

  // Accent: fill for buttons/selection; text version nudged until it reads at 4.5:1 or better.
  const accentFill = !dark && luminance(accent) > 0.9 ? '#09090b' : dark && luminance(accent) < 0.02 ? '#fafafa' : accent;
  let accentText = accentFill;
  for (let i = 1; i <= 10 && contrast(accentText, base) < 4.5; i++) accentText = mix(accentFill, dark ? '#ffffff' : '#000000', i * 0.1);
  const onAccent = contrast(accentFill, '#09090b') >= contrast(accentFill, '#ffffff') ? '#09090b' : '#ffffff';

  const vars: Record<string, string> = dark
    ? {
        '--bg': bg,
        '--surface': '#17171b',
        '--surface-2': '#212126',
        '--surface-3': '#2d2d34',
        '--line': 'rgba(255,255,255,.1)',
        '--line-strong': 'rgba(255,255,255,.17)',
        '--fg': '#ffffff',
        '--fg-dim': '#babac4',
        '--fg-faint': '#8d8d98',
        '--fill': 'rgba(255,255,255,.08)',
        '--fill-strong': 'rgba(255,255,255,.14)',
        '--shadow': '0 16px 40px rgba(0,0,0,.55)',
        '--shadow-sm': '0 4px 14px rgba(0,0,0,.45)',
        '--overlay': 'rgba(0,0,0,.62)',
        // frosted glass: dense enough that text on it keeps the same contrast as on --bg
        '--glass': 'rgba(26,26,31,.74)',
        '--glass-strong': 'rgba(26,26,31,.84)',
        '--glass-edge': 'rgba(255,255,255,.14)',
      }
    : {
        '--bg': bg,
        '--surface': '#ffffff',
        '--surface-2': '#ececf0',
        '--surface-3': '#dedee4',
        '--line': 'rgba(9,9,11,.1)',
        '--line-strong': 'rgba(9,9,11,.18)',
        '--fg': '#000000',
        '--fg-dim': '#45454d',
        '--fg-faint': '#64646d',
        '--fill': 'rgba(9,9,11,.06)',
        '--fill-strong': 'rgba(9,9,11,.11)',
        '--shadow': '0 16px 40px rgba(9,9,11,.12)',
        '--shadow-sm': '0 4px 14px rgba(9,9,11,.07)',
        '--overlay': 'rgba(9,9,11,.35)',
        '--glass': 'rgba(255,255,255,.74)',
        '--glass-strong': 'rgba(255,255,255,.86)',
        '--glass-edge': 'rgba(9,9,11,.08)',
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
