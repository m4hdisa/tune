// Generates the PWA / home-screen icons from the "tune" wordmark (public/brand/tune-logo.svg,
// exported from the Figma file). Usage: npm run icons
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const logo = readFileSync(root + 'brand/tune-logo.svg', 'utf8');
const inner = logo.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const LOGO_W = 65;
const LOGO_H = 44;
const BG = '#0b0b0c'; // off-black, matches the sidebar

/** Square icon: dark background, wordmark centred at `scale` of the icon width. */
function icon(size, { scale, radius }) {
  const w = size * scale;
  const h = (w * LOGO_H) / LOGO_W;
  const x = (size - w) / 2;
  const y = (size - h) / 2;
  const r = radius * size;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${r}" fill="${BG}"/>
  <svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${LOGO_W} ${LOGO_H}" fill="none">${inner}</svg>
</svg>`;
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
}

mkdirSync(root + 'icons', { recursive: true });
writeFileSync(root + 'icons/icon-192.png', icon(192, { scale: 0.56, radius: 0.22 }));
writeFileSync(root + 'icons/icon-512.png', icon(512, { scale: 0.56, radius: 0.22 }));
// maskable: full-bleed background, logo inside the 80% safe zone
writeFileSync(root + 'icons/maskable-512.png', icon(512, { scale: 0.46, radius: 0 }));
// iOS adds its own rounded corners
writeFileSync(root + 'icons/apple-touch-icon.png', icon(180, { scale: 0.56, radius: 0 }));
console.log('Icons written to', root + 'icons');
