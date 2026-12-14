// Draws the app's icons (client/public) from the CodeKod of the opening screen in client/index.html, in the look of
// the app's mark at the top of every screen (look.css .brand-mark): a warm near-black, "odeKod" in white and the
// C in a warm grey under its green beret - the home screen's icon (iPhone and Android), the browser tab's,
// the small one an Android phone shows in its status bar, and the shortcuts' (a long press on the icon), whose
// symbols are the app's own (client/src/components/Icon.tsx).
// Needs Playwright with its Chromium: NODE_PATH=<where playwright is> node scripts/icons.mjs
// Or set CHROMIUM_EXECUTABLE_PATH to an installed Chromium executable.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(`${root}client/index.html`, 'utf8');
const logo = /<svg class="kks-logo"[\s\S]*?<\/svg>/.exec(html)[0];
const viewBox = /viewBox="([^"]+)"/.exec(logo)[1];
const [, , boxW, boxH] = viewBox.split(/\s+/).map(Number);
// the word in its pieces (the opening screen moves them one by one): קק״, then the ס
const pieces = [...logo.matchAll(/<path class="([^"]+)" d="([^"]+)"/g)];
const paths = [pieces.filter((m) => m[1].includes('kks-q') || m[1].includes('kks-g')).map((m) => m[2]).join(''), pieces.find((m) => m[1].includes('kks-s'))[2]];
// setContent has no site origin, and the favicon must also carry its own image.
const beretImage = /<image\b(?=[^>]*\bclass="[^"]*\bkks-beret\b)[^>]*(?:\/>|>[\s\S]*?<\/image>)/.exec(logo)?.[0] ?? '';
const beretDefs = /<defs>[\s\S]*?<\/defs>/.exec(logo)?.[0] ?? '';
const beret = beretImage.replace('href="/brand/green-beret.webp"', () =>
  `href="data:image/webp;base64,${readFileSync(`${root}client/public/brand/green-beret.webp`).toString('base64')}"`
);

// the shortcuts' ground: the icon's dark green, a little lighter at the top, at 150°
const FROM = '#0b2b17';
const TO = '#030a06';
const GROUND = `linear-gradient(150deg, ${FROM} 0%, ${TO} 100%)`;
const WHITE = '#fff';
const GREY = '#b3afa7';

/** the word as wide as asked: קק״ white and the ס grey - or all of it white (the status bar's reads only shape) */
const word = (width, plain = false) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${(width * boxH) / boxW}">${beretDefs}${paths
    .map((d, i) => `<path d="${d}" fill="${plain || i === 0 ? WHITE : GREY}"/>`)
    .join('')}${plain ? `<g style="filter:brightness(0) invert(1)">${beret}</g>` : beret}</svg>`;

// [file, size, the word's width as a share of it, on the ground (or clear, for the status bar's)]
// The home screen's icons fill their square - the phone rounds the corners, and Android cuts its own shape
// out of the middle: the word stays inside the circle that every shape keeps (80% across).
const PNGS = [['badge-96.png', 96, 0.9, false]];
// the home screen's icons: the app as it looks from outside (client/brand/app-icon.svg) - a C holding "</>" and a
// K with a green arm, on dark green - filling the square: the phone rounds the corners, and Android's own shapes
// keep the middle, where the letters are
const appIcon = readFileSync(`${root}client/brand/app-icon.svg`, 'utf8');
const sized = (size) => appIcon.replace('<svg ', `<svg width="${size}" height="${size}" `);
const HOME = [
  ['apple-touch-icon.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
];

// the shortcuts (manifest.webmanifest): a symbol of the app's, white on the same ground
const icons = readFileSync(`${root}client/src/components/Icon.tsx`, 'utf8');
const glyph = (name) => {
  const m = new RegExp(`\\n  ${name}: '([^']+)'`).exec(icons);
  if (!m) throw new Error(`no icon named ${name} in Icon.tsx`);
  return m[1];
};
const SHORTCUTS = [
  ['task', 'plus'],
  ['weeknote', 'lightbulb'],
  ['my', 'my'],
  ['schedule', 'calendar'],
];
const symbol = (name, width) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${width}" height="${width}" fill="none" stroke="${WHITE}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${glyph(name)}"/></svg>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
const draw = async (file, size, inner, ground) => {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${ground ? GROUND : 'transparent'}">${inner}</body></html>`,
  );
  await page.screenshot({ path: `${root}client/public/${file}`, omitBackground: !ground });
  await page.close();
  console.log('drawn', file);
};
for (const [name, size] of HOME) await draw(name, size, sized(size), false);
// the status bar's: the letters alone, white on nothing (Android reads only their shape)
for (const [name, size] of PNGS) await draw(name, size, sized(size).replace(/<rect class="ground"[^>]*\/>/, '').replace(/fill="url\(#green\)"/, 'fill="#fff"').replace('fill="#f6f6f2"', 'fill="#fff"'), false);
for (const [file, name] of SHORTCUTS) await draw(`shortcuts/${file}.png`, 96, symbol(name, 48), true);
await browser.close();

writeFileSync(
  `${root}client/public/favicon.svg`,
  // the browser tab's: the home screen's icon with its corners rounded
  appIcon.replace('<rect class="ground" x="72" y="72" width="1110" height="1110"', '<rect class="ground" x="72" y="72" width="1110" height="1110" rx="240"'),
);
console.log('drawn favicon.svg');
