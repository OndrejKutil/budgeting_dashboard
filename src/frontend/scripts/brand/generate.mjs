#!/usr/bin/env node
/**
 * Draws every outward-facing brand image from one source: the "Flow" mark (the landing page's
 * Sankey reduced to one income bar splitting into a grey ribbon and the amber "left over" one).
 *
 * Writes:
 *   public/favicon.svg, public/favicon.ico (16, 32, 48)   browser tab
 *   public/apple-touch-icon.png (180)                      iOS "Add to Home Screen"
 *   public/icon-192.png, public/icon-512.png               PWA manifest, purpose "any"
 *   public/icon-maskable-512.png                           PWA manifest, purpose "maskable"
 *   public/og.png (1200 x 630)                             link previews
 *   ../mobile/ios/.../AppIcon-512@2x.png (1024, opaque)    native iOS app icon
 *   ../mobile/ios/.../splash-2732x2732*.png                native iOS launch splash
 *
 * Run from src/frontend (needs Playwright with Chromium, which is not a project dependency):
 *   npm i --no-save playwright && npx playwright install chromium
 *   node scripts/brand/generate.mjs
 *
 * sankey.svg is a snapshot of the landing hero chart (its inline styles included). Re-take it if
 * the landing sample data changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is missing: npm i --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '../..');
const pub = path.join(frontend, 'public');
const ios = path.resolve(frontend, '../mobile/ios/App/App/Assets.xcassets');
const font = path.join(frontend, 'node_modules/@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2');

// Same values as --background, --primary and --foreground in src/index.css (dark theme).
const BG = '#0b0c0e';
const AMBER = '#f5a524';
const LIGHT = '#f3f3f2';

/** The mark on a 1024 grid. Its content sits inside x 212-812, y 176-848. */
const MARK = `
  <path d="M300,236 C540,236 540,176 812,176 L812,424 C540,424 540,500 300,500 Z" fill="${LIGHT}" fill-opacity=".34"/>
  <path d="M300,524 C540,524 540,640 812,640 L812,848 C540,848 540,788 300,788 Z" fill="${AMBER}"/>
  <rect x="212" y="236" width="88" height="552" rx="16" fill="${LIGHT}"/>`;

/** tile: "square" (full bleed, the OS rounds it) or "rounded" (own corners, transparent outside). */
const iconSvg = ({ tile = 'square', scale = 1 } = {}) => {
  const bg = tile === 'rounded'
    ? `<rect width="1024" height="1024" rx="228" fill="${BG}"/>`
    : `<rect width="1024" height="1024" fill="${BG}"/>`;
  const t = scale === 1 ? '' : ` transform="translate(512 512) scale(${scale}) translate(-512 -512)"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${bg}<g${t}>${MARK}</g></svg>`;
};

const fontFace = `@font-face{font-family:'Hanken Grotesk Variable';src:url('file://${font}') format('woff2');font-weight:100 900}`;

const ogHtml = () => {
  const sankey = fs.readFileSync(path.join(here, 'sankey.svg'), 'utf8');
  const icon = iconSvg({ tile: 'rounded' }).replace('<svg ', '<svg width="44" height="44" ');
  return `<!doctype html><style>${fontFace}
    *{box-sizing:border-box}
    body{margin:0;width:1200px;height:630px;background:${BG};color:${LIGHT};font-family:'Hanken Grotesk Variable';position:relative;overflow:hidden}
    .icon{display:flex;border-radius:10px;box-shadow:0 0 0 1.5px rgb(255 255 255 / .12)}
  </style>
  <div style="position:absolute;left:72px;top:64px;display:flex;align-items:center;gap:14px">
    <span class="icon">${icon}</span><span style="font-size:24px;font-weight:650;letter-spacing:-.01em">Budgeting Dashboard</span>
  </div>
  <div style="position:absolute;left:72px;top:0;bottom:0;width:440px;display:flex;align-items:center">
    <div style="font-size:64px;line-height:1.04;font-weight:650;letter-spacing:-.025em">See where your money goes, every month.</div>
  </div>
  <div style="position:absolute;left:548px;top:187px;width:783px;transform:scale(.8);transform-origin:0 0">${sankey}</div>
  <div style="position:absolute;left:72px;bottom:56px;font-size:20px;color:#9a9b9e">budget.ondrejkutil.com</div>`;
};

/** An .ico holding PNG images (supported by every current browser). */
const ico = (pngs) => {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); // colour planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
};

const browser = await chromium.launch();
const page = await browser.newPage();
const tmp = path.join(here, '.render.html');

async function render(html, width, height, { transparent = false } = {}) {
  fs.writeFileSync(tmp, html);
  await page.setViewportSize({ width, height });
  await page.goto(`file://${tmp}`);
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ omitBackground: transparent, type: 'png' });
}
const svgPage = (svg, size) =>
  `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`;
const icon = (size, opts) => render(svgPage(iconSvg(opts), size), size, size, { transparent: opts?.tile === 'rounded' });
const write = (file, data) => {
  fs.writeFileSync(file, data);
  console.log('wrote', path.relative(frontend, file));
};

try {
  write(path.join(pub, 'favicon.svg'), iconSvg({ tile: 'rounded' }) + '\n');
  const favs = [];
  for (const size of [16, 32, 48]) favs.push({ size, data: await icon(size, { tile: 'rounded' }) });
  write(path.join(pub, 'favicon.ico'), ico(favs));
  write(path.join(pub, 'apple-touch-icon.png'), await icon(180));
  write(path.join(pub, 'icon-192.png'), await icon(192, { tile: 'rounded' }));
  write(path.join(pub, 'icon-512.png'), await icon(512, { tile: 'rounded' }));
  // Maskable: the mark shrunk into the central safe circle (radius 40%) so no launcher crops it.
  write(path.join(pub, 'icon-maskable-512.png'), await icon(512, { scale: 0.8 }));
  write(path.join(pub, 'og.png'), await render(ogHtml(), 1200, 630));

  // iOS app icons must be opaque: the square tile has no transparent pixels.
  write(path.join(ios, 'AppIcon.appiconset/AppIcon-512@2x.png'), await icon(1024));
  const splash = await render(`<!doctype html><style>html,body{margin:0;background:${BG}}</style>`, 2732, 2732);
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    write(path.join(ios, 'Splash.imageset', name), splash);
  }
} finally {
  await browser.close();
  fs.rmSync(tmp, { force: true });
}
