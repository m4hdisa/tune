// Every app icon, cut from one picture: public/brand/app-icon.png (1024×1024, full bleed, made with
// Higgsfield; keep its artwork inside the middle 60% so round and squircle masks don't cut it).
// Usage: npm run icons   → web icons, the Windows/macOS source for `tauri icon`, and the Android
// launcher icons and splash screens.
import { Resvg } from '@resvg/resvg-js';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const art = `data:image/png;base64,${readFileSync(root + 'public/brand/app-icon.png').toString('base64')}`;
/** The picture's own edge colour: what shows around it on splash screens and Android's icon background. */
const BG = '#060016';

/**
 * A w×h PNG: background, then the picture at `scale` of the shorter side, centred.
 * shape: 'square' (full bleed), 'rounded' (squircle-ish corners, transparent outside), 'circle'.
 * fade: the picture's edges melt into the background (when it is smaller than the canvas), so no square shows.
 */
function render(w, h, { scale = 1, shape = 'square', radius = 0.22, background = BG, fade = scale < 1 } = {}) {
  const s = Math.min(w, h) * scale;
  const x = (w - s) / 2;
  const y = (h - s) / 2;
  const clip =
    shape === 'circle'
      ? `<clipPath id="c"><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2}"/></clipPath>`
      : shape === 'rounded'
        ? `<clipPath id="c"><rect width="${w}" height="${h}" rx="${radius * Math.min(w, h)}"/></clipPath>`
        : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>${clip}${
    fade
      ? `<radialGradient id="fg" cx="0.5" cy="0.5" r="0.5"><stop offset="0.72" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <mask id="fm" maskContentUnits="userSpaceOnUse"><rect x="${x}" y="${y}" width="${s}" height="${s}" fill="url(#fg)"/></mask>`
      : ''
  }</defs>
  <g${clip ? ' clip-path="url(#c)"' : ''}>
    ${background === 'none' ? '' : `<rect width="${w}" height="${h}" fill="${background}"/>`}
    <image x="${x}" y="${y}" width="${s}" height="${s}" href="${art}" xlink:href="${art}" preserveAspectRatio="xMidYMid slice"${fade ? ' mask="url(#fm)"' : ''}/>
  </g>
</svg>`;
  return new Resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng();
}

/* ── web (PWA, favicon, iOS home screen) ── */
const web = root + 'public/icons/';
mkdirSync(web, { recursive: true });
writeFileSync(web + 'icon-192.png', render(192, 192, { shape: 'rounded' }));
writeFileSync(web + 'icon-512.png', render(512, 512, { shape: 'rounded' }));
writeFileSync(web + 'maskable-512.png', render(512, 512)); // the OS applies its own mask
writeFileSync(web + 'apple-touch-icon.png', render(180, 180)); // iOS rounds the corners itself
console.log('web icons written');

/* ── desktop: Tauri makes .ico / .icns / Store logos from one rounded PNG ── */
const desktop = root + 'src-tauri/app-icon.png';
writeFileSync(desktop, render(1024, 1024, { shape: 'rounded' }));
execSync(`npx tauri icon "${desktop}"`, { cwd: root, stdio: 'inherit' });

/* ── Android (Capacitor) ── */
const res = root + 'android/app/src/main/res/';
if (existsSync(res)) {
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(densities)) {
    const dir = `${res}mipmap-${d}/`;
    const legacy = Math.round(48 * k);
    writeFileSync(dir + 'ic_launcher.png', render(legacy, legacy, { shape: 'rounded', radius: 0.18 }));
    writeFileSync(dir + 'ic_launcher_round.png', render(legacy, legacy, { shape: 'circle', scale: 0.9 }));
    // adaptive icon: 108dp canvas of which the launcher shows the middle 72dp (often as a circle);
    // the picture is a little smaller so the letter's top and foot stay inside, its dark edge blends
    // into the background colour
    const fg = Math.round(108 * k);
    writeFileSync(dir + 'ic_launcher_foreground.png', render(fg, fg, { scale: 0.84 }));
  }
  writeFileSync(
    `${res}values/ic_launcher_background.xml`,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`,
  );
  // splash screens: same size as before, the icon in the middle of the dark background
  let splashes = 0;
  for (const dir of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
    const file = `${res}${dir}/splash.png`;
    if (!existsSync(file)) continue;
    const b = readFileSync(file);
    const w = b.readUInt32BE(16);
    const h = b.readUInt32BE(20);
    writeFileSync(file, render(w, h, { scale: 0.42 }));
    splashes++;
  }
  console.log(`Android icons written; ${splashes} splash screens replaced`);
}

/* ── the custom Windows installer (installer/): its window icon and the picture in its window ── */
const setup = root + 'installer/';
if (existsSync(setup)) {
  mkdirSync(setup + 'icons', { recursive: true });
  for (const f of ['icon.ico', '32x32.png', '128x128.png']) writeFileSync(setup + 'icons/' + f, readFileSync(root + 'src-tauri/icons/' + f));
  writeFileSync(setup + 'ui/icon.png', render(256, 256, { shape: 'rounded' }));
  console.log('installer icons written');
}
