// Renders the PNG icons that the PWA manifest and iOS need from public/icon.svg.
// Run `npm run icons` after changing the SVG and commit the PNGs (they are small).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'icons');
mkdirSync(out, { recursive: true });
const svgText = readFileSync(join(root, 'public', 'icon.svg'), 'utf8');

async function png(name, size, svg) {
  const buf = await sharp(Buffer.from(svg), { density: 72 * (size / 64) })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
  writeFileSync(join(out, name), buf);
  console.log(`${name} ${size}x${size} ${buf.length} bytes`);
}

// "any": the SVG as drawn (rounded corners, transparent outside).
await png('icon-192.png', 192, svgText);
await png('icon-512.png', 512, svgText);

// The symbol without its rounded background square.
const symbol = svgText
  .replace(/<rect width="64" height="64" rx="12" fill="#1f6f5c"\/>/, '')
  .replace(/^<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '');
const frame = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#1f6f5c"/>${inner}</svg>`;

// "maskable": the OS crops the icon to its own shape, so the background must reach the edges
// and the symbol must stay inside the central safe zone. Same colours, symbol at 80 %.
await png('icon-maskable-512.png', 512, frame(`<g transform="translate(6.4 6.4) scale(0.8)">${symbol}</g>`));

// iOS ignores the manifest and transparency: a square, opaque 180 px image.
await png('apple-touch-icon.png', 180, frame(symbol));
