// Writes the PR comment and gathers the images it links to.
//
//   node report.mjs --shots <dir with before/, after/, diff/> --upload <dir> --images-url <url> \
//     --head <sha> --base <sha> --themes dark
//
// Images used by the comment are copied into --upload; the workflow pushes that folder to the
// PR's screenshots branch, and --images-url is where that folder can be read from.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PAGES, VIEWPORTS, LIGHT_LABEL } from './config.mjs';

const MARKER = '<!-- pr-screenshots -->';
const MAX_DETAILED = 20;

const { values: args } = parseArgs({
  options: {
    shots: { type: 'string' }, upload: { type: 'string' }, 'images-url': { type: 'string' },
    head: { type: 'string' }, base: { type: 'string' }, themes: { type: 'string', default: 'dark' }, out: { type: 'string' },
  },
});
const dir = (sub) => path.join(args.shots, sub);
const summary = JSON.parse(fs.readFileSync(dir('diff/summary.json'), 'utf8'));
const readJson = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
const capture = readJson(dir('after/capture.json'));
const captureBefore = readJson(dir('before/capture.json'));
const themes = args.themes.split(',');

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pageOrder = PAGES.map((p) => slug(p.name));
const vpOrder = VIEWPORTS.map((v) => v.name);
const VP_LABEL = { desktop: 'Desktop', iphone: 'iPhone' };

function parse(file) {
  const [page, vp, theme] = file.replace(/\.png$/, '').split('--');
  const name = PAGES.find((p) => slug(p.name) === page)?.name ?? page;
  const label = `${name}, ${VP_LABEL[vp] ?? vp}${themes.length > 1 ? `, ${theme}` : ''}`;
  return { page, vp, theme, label };
}
const order = (a, b) => {
  const pa = parse(a.file);
  const pb = parse(b.file);
  return pageOrder.indexOf(pa.page) - pageOrder.indexOf(pb.page) || vpOrder.indexOf(pa.vp) - vpOrder.indexOf(pb.vp) || pa.theme.localeCompare(pb.theme);
};

// Copies an image into the upload folder and returns its public URL.
function publish(from, as) {
  const to = path.join(args.upload, as);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  return `${args['images-url']}/${as}`;
}

const img = (url, width) => `<a href="${url}"><img src="${url}" width="${width}"></a>`;
const changed = [...summary.changed].sort(order);
const added = [...summary.added].sort(order);
const total = summary.changed.length + summary.added.length + summary.unchanged.length;
const short = (sha) => (sha ?? '').slice(0, 7);
const lines = [MARKER];

if (!changed.length && !added.length && !summary.removed.length) {
  lines.push(`### Screenshots: no visual changes`, '', `All ${total} screenshots match \`main\`.`);
} else {
  const counts = [`${changed.length} of ${total} changed`];
  if (added.length) counts.push(`${added.length} new`);
  if (summary.removed.length) counts.push(`${summary.removed.length} removed`);
  lines.push(`### Screenshots: ${counts.join(', ')}`);
}
lines.push('', `<sub>Commit ${short(args.head)} compared with \`main\` at ${short(args.base)}. ${themes.length > 1 ? 'Dark and light themes' : `Dark theme; add the \`${LIGHT_LABEL}\` label for light too`}. Desktop 1440 px wide, iPhone 390 px. Fake data, so numbers don't change between runs.</sub>`);

changed.forEach((c, n) => {
  const { label } = parse(c.file);
  const full = {
    before: publish(path.join(dir('before'), c.file), `full/before/${c.file}`),
    after: publish(path.join(dir('after'), c.file), `full/after/${c.file}`),
    diff: publish(path.join(dir('diff'), c.file), `full/diff/${c.file}`),
  };
  const links = `Whole page: [before](${full.before}) · [after](${full.after}) · [changes in red](${full.diff})`;
  if (n >= MAX_DETAILED) { lines.push(`- **${label}**: ${links}`); return; }
  lines.push('', `#### ${label}`);
  if (c.resized) lines.push(`<sub>Page height ${c.before[1] / (c.file.includes('--iphone--') ? 2 : 1)} → ${c.after[1] / (c.file.includes('--iphone--') ? 2 : 1)} px</sub>`, '');
  const width = c.file.includes('--iphone--') ? 360 : 420;
  lines.push('<table><tr><th>Before</th><th>After</th></tr>');
  for (const crop of c.crops) {
    lines.push(`<tr><td>${img(publish(path.join(dir('diff'), crop.before), crop.before), width)}</td><td>${img(publish(path.join(dir('diff'), crop.after), crop.after), width)}</td></tr>`);
  }
  lines.push('</table>', '', `<sub>${links}</sub>`);
  if (n === MAX_DETAILED - 1 && changed.length > MAX_DETAILED) lines.push('', `**${changed.length - MAX_DETAILED} more changed:**`);
});

if (added.length) {
  lines.push('', '#### New pages');
  for (const a of added) {
    const url = publish(path.join(dir('after'), a.file), `full/after/${a.file}`);
    lines.push('', `<details><summary>${parse(a.file).label}</summary>`, '', img(url, a.file.includes('--iphone--') ? 360 : 700), '</details>');
  }
}
if (summary.removed.length) lines.push('', `**No longer captured:** ${summary.removed.map((r) => parse(r.file).label).join(' · ')}`);
if (summary.unchanged.length && (changed.length || added.length)) {
  // Name a page once when all its sizes are unchanged, otherwise name the unchanged sizes.
  const touched = new Set([...changed, ...added].map((c) => parse(c.file).page));
  const names = [];
  for (const u of [...summary.unchanged].sort(order)) {
    const p = parse(u.file);
    const name = touched.has(p.page) ? p.label : PAGES.find((x) => slug(x.name) === p.page)?.name ?? p.page;
    if (!names.includes(name)) names.push(name);
  }
  lines.push('', `<details><summary>${summary.unchanged.length} unchanged</summary>`, '', names.join(' · '), '</details>');
}

const notes = [];
// Only problems this PR introduces: ones already on main would otherwise repeat on every PR.
const onMain = new Set((captureBefore.overflow ?? []).map((o) => `${o.page}|${o.viewport}`));
for (const o of (capture.overflow ?? []).filter((x) => !onMain.has(`${x.page}|${x.viewport}`))) notes.push(`**${o.page}** is wider than the screen at ${VP_LABEL[o.viewport] ?? o.viewport} size (${o.width} px instead of ${VIEWPORTS.find((v) => v.name === o.viewport)?.width} px), so it scrolls sideways.`);
for (const f of (capture.failures ?? []).filter((x) => !(captureBefore.failures ?? []).includes(x))) notes.push(`Error on ${f}`);
if (capture.unmocked?.length) notes.push(`These API calls have no fake data yet, so the pages got empty lists: ${capture.unmocked.map((u) => `\`${u}\``).join(', ')}. Add them to \`src/frontend/screenshots/fixtures.mjs\`.`);
if (notes.length) lines.push('', '#### Notes', ...notes.map((n) => `- ${n}`));

fs.writeFileSync(args.out ?? path.join(args.shots, 'comment.md'), `${lines.join('\n')}\n`);
console.log(`Comment written; ${fs.existsSync(args.upload) ? fs.readdirSync(args.upload, { recursive: true }).filter((f) => f.endsWith('.png')).length : 0} images to upload.`);
