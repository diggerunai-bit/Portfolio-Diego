// Genera los iconos PNG a partir de public/favicon.svg. Uso: node scripts/icons.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const svg = readFileSync('public/favicon.svg', 'utf8');
const square = svg.replace(' rx="112"', '');
// Android recorta este: el dibujo va suelto y el degradado llena todo el fondo, sin costura.
const loose = svg.replace(/<rect [^>]*>/, '');
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, art, pad] of [
  ['icon-192', 192, svg, 0], ['icon-512', 512, svg, 0], ['icon-maskable-512', 512, loose, 0.08], ['apple-touch-icon', 180, square, 0],
]) {
  await p.setViewportSize({ width: size, height: size });
  const s = size * (1 - pad * 2);
  await p.setContent(`<body style="margin:0;display:grid;place-items:center;height:100vh;background:${pad ? 'linear-gradient(135deg, #3f6bf5, #7d38e8)' : 'transparent'}"><div style="width:${s}px;height:${s}px">${art}</div>`);
  await p.screenshot({ path: `public/${name}.png`, omitBackground: true });
}
await b.close();
