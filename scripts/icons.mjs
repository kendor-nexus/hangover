// Renders the PNG icons of the manifest from web/public/favicon.svg (docs/04-impl.md, Local development).
// Run after a change of the app mark: node scripts/icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const pub = new URL('../web/public/', import.meta.url);
const favicon = readFileSync(new URL('favicon.svg', pub), 'utf8');
const glyph = /<g [^>]*>(.*)<\/g>/s.exec(favicon)?.[1];
const accent = /fill="(#[0-9a-f]{6})"/.exec(favicon)?.[1];
if (!glyph || !accent) throw new Error('favicon.svg has no glyph or accent');

/** Mark on a 32 grid: rounded like the favicon, or full square for masks; glyph size in units. */
const mark = ({ rounded, size }) => {
  const offset = (32 - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="${rounded ? 7 : 0}" fill="${accent}"/>
    <g transform="translate(${offset} ${offset}) scale(${size / 24})" fill="none" stroke="#fff"
      stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyph}</g></svg>`;
};

const icons = [
  // Manifest: same mark as the favicon.
  ['icon-192.png', 192, mark({ rounded: true, size: 20 })],
  ['icon-512.png', 512, mark({ rounded: true, size: 20 })],
  // Android crops maskable icons to a shape inside the middle 80 %; the glyph stays within.
  ['icon-maskable-512.png', 512, mark({ rounded: false, size: 15 })],
  // iOS rounds the corners itself and wants no transparency.
  ['apple-touch-icon.png', 180, mark({ rounded: false, size: 18 })],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, px, svg] of icons) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px}</style>${svg}`,
  );
  writeFileSync(new URL(name, pub), await page.screenshot({ omitBackground: true }));
  console.log(`web/public/${name}`);
}
await browser.close();
