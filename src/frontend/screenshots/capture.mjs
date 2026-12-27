// Takes a screenshot of every page in config.mjs, for every size and theme.
//
//   node capture.mjs --dist ../dist --out shots/after [--themes dark,light] [--only overview,budget]
//
// The site is built with VITE_API_BASE_URL set to MOCK_API, served from --dist, and every API
// request is answered by fixtures.mjs. Other outside requests (fonts, analytics) are blocked so
// nothing on the network can change a screenshot.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import * as pw from 'playwright';
import { PAGES, VIEWPORTS, THEMES, TODAY, MOCK_API, SETTLE_MS } from './config.mjs';
import { respond, fakeToken, USER_ID } from './fixtures.mjs';

const { values: args } = parseArgs({
  options: {
    dist: { type: 'string' }, out: { type: 'string' }, themes: { type: 'string' }, only: { type: 'string' },
    // Local runs without WebKit installed: --browser chromium uses Chromium for every size.
    browser: { type: 'string' },
  },
});
if (!args.dist || !args.out) throw new Error('Usage: node capture.mjs --dist <built site> --out <folder>');
const themes = args.themes ? args.themes.split(',') : THEMES;
const only = args.only?.split(',').map((s) => s.trim().toLowerCase());
const pages = PAGES.filter((p) => !only || only.includes(slug(p.name)));
fs.mkdirSync(args.out, { recursive: true });

function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

// ---- static server with SPA fallback
const dist = path.resolve(args.dist);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(dist, decodeURIComponent(url.pathname));
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const unmocked = new Set();
const failures = [];
const overflow = [];
const token = fakeToken();
const PARALLEL = 4;

async function shoot(context, vp, theme, pg) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(({ auth, theme, token, userId, storage }) => {
    localStorage.setItem('theme', theme);
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, JSON.stringify(value));
    if (auth) {
      localStorage.setItem('finance_access_token', token);
      localStorage.setItem('finance_refresh_token', 'refresh');
      localStorage.setItem('finance_user_id', userId);
    }
  }, { auth: !!pg.auth, theme, token, userId: USER_ID, storage: pg.storage ?? {} });
  const file = path.join(args.out, `${slug(pg.name)}--${vp.name}--${theme}.png`);
  const label = `${pg.name} (${vp.name}, ${theme})`;
  try {
    await page.goto(origin + pg.path, { waitUntil: 'networkidle', timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    // Scroll through the page once so sections that animate in when scrolled into view have
    // played, then back to the top.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight * 0.8) {
        scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 100));
      }
      scrollTo(0, 0);
    });
    await page.waitForTimeout(300);
    // The window is grown to the page's full height and a plain screenshot taken, rather than a
    // full-page screenshot: that one briefly resizes the page as it's taken, which restarts chart
    // animations, and it leaves bars fixed to the bottom of the screen (the phone's tab bar)
    // halfway down the image. Sizes given in screen heights (min-h-screen) are frozen first, so
    // they keep the phone's or laptop's height instead of stretching to the whole page.
    const width = await page.evaluate(() => {
      for (const el of document.querySelectorAll('body, body *')) {
        const cs = getComputedStyle(el);
        for (const prop of ['min-height', 'max-height']) {
          const v = cs.getPropertyValue(prop);
          if (v.endsWith('px') && v !== '0px') el.style.setProperty(prop, v, 'important');
        }
      }
      return document.documentElement.scrollWidth;
    });
    if (width > vp.width + 1) overflow.push({ page: pg.name, viewport: vp.name, width });
    for (let i = 0; i < 3; i++) {
      const height = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), 16000);
      if (height <= page.viewportSize().height) break;
      await page.setViewportSize({ width: vp.width, height });
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(SETTLE_MS);
    // Keep taking screenshots until two in a row are identical, so a late fade-in or a slow chart
    // can't be caught halfway (the same approach as Playwright's own toHaveScreenshot).
    let shot = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    let stable = false;
    for (let i = 0; i < 8 && !stable; i++) {
      await page.waitForTimeout(400);
      const next = await page.screenshot({ animations: 'disabled', caret: 'hide' });
      stable = next.equals(shot);
      shot = next;
    }
    if (!stable) failures.push(`${label}: still changing after several seconds (an endless animation?)`);
    fs.writeFileSync(file, shot);
    if (errors.length) failures.push(`${label}: ${errors[0]}`);
    console.log(`ok   ${path.basename(file)}`);
  } catch (e) {
    failures.push(`${label}: ${e.message.split('\n')[0]}`);
    console.log(`FAIL ${path.basename(file)}: ${e.message.split('\n')[0]}`);
  }
  await page.close();
}

async function runViewport(vp) {
  const browser = await pw[args.browser ?? vp.browser].launch();
  // Logged-out and logged-in pages get separate browser sessions: pages in one session share
  // storage, so a dashboard page's login would otherwise show up on public pages.
  for (const theme of themes) {
    for (const auth of [false, true]) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor,
        isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch,
        colorScheme: theme, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'Europe/Prague', serviceWorkers: 'block',
      });
      // Dates are frozen at TODAY; timers and animations still run at normal speed.
      await context.clock.setFixedTime(new Date(TODAY));
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return route.continue();
        if (url.origin === MOCK_API) {
          const body = respond(route.request().method(), url.pathname, url.searchParams);
          if (body === undefined) unmocked.add(`${route.request().method()} ${url.pathname}`);
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body ?? { success: true, message: 'OK', data: [] }) });
        }
        return route.abort();
      });
      const queue = pages.filter((p) => !!p.auth === auth);
      await Promise.all(Array.from({ length: PARALLEL }, async () => {
        while (queue.length) await shoot(context, vp, theme, queue.shift());
      }));
      await context.close();
    }
  }
  await browser.close();
}

await Promise.all(VIEWPORTS.map(runViewport));
server.close();

if (unmocked.size) console.log(`\nUnmocked API calls (answered with empty data; add them to fixtures.mjs):\n  ${[...unmocked].sort().join('\n  ')}`);
if (overflow.length) console.log(`\nWider than the screen:\n  ${overflow.map((o) => `${o.page} (${o.viewport}): ${o.width}px`).join('\n  ')}`);
if (failures.length) console.log(`\nPage errors:\n  ${failures.join('\n  ')}`);
fs.writeFileSync(path.join(args.out, 'capture.json'), JSON.stringify({ unmocked: [...unmocked].sort(), failures, overflow }, null, 2));
