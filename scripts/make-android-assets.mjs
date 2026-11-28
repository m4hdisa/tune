// Android launcher icons + splash screens from the "tune" wordmark.
// Usage: npm run icons:android   (after `npx cap add android`)
import { Resvg } from '@resvg/resvg-js';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const res = root + 'android/app/src/main/res/';
if (!existsSync(res)) throw new Error('Run `npx cap add android` first');

const logo = readFileSync(root + 'public/brand/tune-logo.svg', 'utf8');
const inner = logo.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const LOGO_W = 65;
const LOGO_H = 44;
const BG = '#0b0b0c';

function render(w, h, { logoWidth, shape = 'rect', background = BG }) {
  const lw = logoWidth;
  const lh = (lw * LOGO_H) / LOGO_W;
  const bg =
    shape === 'circle'
      ? `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2}" fill="${background}"/>`
      : background === 'none'
        ? ''
        : `<rect width="${w}" height="${h}" fill="${background}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${bg}
  <svg x="${(w - lw) / 2}" y="${(h - lh) / 2}" width="${lw}" height="${lh}" viewBox="0 0 ${LOGO_W} ${LOGO_H}" fill="none">${inner}</svg></svg>`;
  return new Resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng();
}

/** width/height of an existing PNG (from its IHDR chunk) */
const pngSize = (file) => {
  const b = readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(densities)) {
  const dir = `${res}mipmap-${d}/`;
  const legacy = Math.round(48 * k);
  writeFileSync(dir + 'ic_launcher.png', render(legacy, legacy, { logoWidth: legacy * 0.62 }));
  writeFileSync(dir + 'ic_launcher_round.png', render(legacy, legacy, { logoWidth: legacy * 0.58, shape: 'circle' }));
  // adaptive icon foreground: 108dp canvas, keep the logo inside the 66dp safe zone
  const fg = Math.round(108 * k);
  writeFileSync(dir + 'ic_launcher_foreground.png', render(fg, fg, { logoWidth: fg * 0.44, background: 'none' }));
}

writeFileSync(
  `${res}values/ic_launcher_background.xml`,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`,
);

// splash screens: replace every splash.png with the same size, dark background + logo
let splashCount = 0;
for (const dir of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
  const file = `${res}${dir}/splash.png`;
  if (!existsSync(file)) continue;
  const { w, h } = pngSize(file);
  writeFileSync(file, render(w, h, { logoWidth: Math.min(w, h) * 0.28 }));
  splashCount++;
}
console.log(`Android icons written; ${splashCount} splash screens replaced`);
