// Compares two folders of screenshots and writes the diff images plus a summary.
//
//   node compare.mjs --before shots/before --after shots/after --out shots/diff
//
// A page counts as changed when more than THRESHOLD_PIXELS pixels differ (anti-aliasing noise
// is ignored), or when its height changed.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const THRESHOLD_PIXELS = 20;
const MAX_CROPS = 3;

const { values: args } = parseArgs({ options: { before: { type: 'string' }, after: { type: 'string' }, out: { type: 'string' } } });
if (!args.before || !args.after || !args.out) throw new Error('Usage: node compare.mjs --before <dir> --after <dir> --out <dir>');
fs.mkdirSync(path.join(args.out, 'crops'), { recursive: true });

const pngs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort() : []);
const before = new Set(pngs(args.before));
const after = pngs(args.after);
const read = (f) => PNG.sync.read(fs.readFileSync(f));

// Where the two images differ, grouped into regions: rows close together join up, and each
// region keeps the left and right edge of its changes.
function changedRegions(a, b, width, height) {
  const differs = (i) => Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) + Math.abs(a.data[i + 3] - b.data[i + 3]) > 48;
  const gap = Math.round(width * 0.1);
  const regions = [];
  for (let y = 0; y < height; y++) {
    let x0 = -1;
    let x1 = -1;
    for (let x = 0; x < width; x++) {
      if (differs((y * width + x) * 4)) { if (x0 < 0) x0 = x; x1 = x; }
    }
    if (x0 < 0) continue;
    const last = regions.at(-1);
    if (last && y - last.y1 <= gap) Object.assign(last, { y1: y, x0: Math.min(last.x0, x0), x1: Math.max(last.x1, x1) });
    else regions.push({ y0: y, y1: y, x0, x1 });
  }
  return regions;
}

// Cuts each changed region out of the before and after images, with some page around it. A
// region that runs on (content inserted pushes the rest of the page down) is cut at a readable
// height: its top is where the change starts. Wide (desktop) pages are also cut sideways, to at
// least half their width, so a small change isn't shrunk to nothing in the comment.
function writeCrops(a, b, width, height, regions, base, cutSideways) {
  const pad = Math.round(Math.min(width, 800) * 0.12);
  const maxH = Math.round(Math.min(width, 800) * 1.1);
  const minH = Math.round(Math.min(width, 800) * 0.35);
  const boxes = [];
  for (const r of regions) {
    const y0 = Math.max(0, r.y0 - pad);
    const y1 = Math.min(height, Math.max(r.y1 + pad, y0 + minH), y0 + maxH);
    const last = boxes.at(-1);
    if (last && y0 <= last.y1) Object.assign(last, { y1: Math.max(last.y1, y1), x0: Math.min(last.x0, r.x0), x1: Math.max(last.x1, r.x1) });
    else boxes.push({ y0, y1, x0: r.x0, x1: r.x1 });
  }
  return boxes.slice(0, MAX_CROPS).map((box, n) => {
    let x0 = 0;
    let w = width;
    if (cutSideways) {
      w = Math.min(width, Math.max(Math.round(width / 2), box.x1 - box.x0 + 2 * pad));
      x0 = Math.min(width - w, Math.max(0, Math.round((box.x0 + box.x1) / 2 - w / 2)));
    }
    const h = box.y1 - box.y0;
    const names = {};
    for (const [label, img] of [['before', a], ['after', b]]) {
      const out = new PNG({ width: w, height: h });
      PNG.bitblt(img, out, x0, box.y0, w, h, 0, 0);
      names[label] = `crops/${base}--${n + 1}--${label}.png`;
      fs.writeFileSync(path.join(args.out, names[label]), PNG.sync.write(out));
    }
    return { y0: box.y0, y1: box.y1, x0, width: w, ...names };
  });
}

// Pads an image with transparent rows/columns so two pages of different sizes can be compared.
function padTo(img, width, height) {
  if (img.width === width && img.height === height) return img;
  const out = new PNG({ width, height });
  PNG.bitblt(img, out, 0, 0, img.width, img.height, 0, 0);
  return out;
}

const result = { changed: [], added: [], removed: [], unchanged: [] };
for (const file of after) {
  if (!before.has(file)) { result.added.push({ file }); continue; }
  const a = read(path.join(args.before, file));
  const b = read(path.join(args.after, file));
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const diff = new PNG({ width, height });
  const pa = padTo(a, width, height);
  const pb = padTo(b, width, height);
  const pixels = pixelmatch(pa.data, pb.data, diff.data, width, height, {
    threshold: 0.1, alpha: 0.25, diffColor: [229, 72, 77], aaColor: [229, 72, 77], includeAA: false,
  });
  const resized = a.width !== b.width || a.height !== b.height;
  if (pixels > THRESHOLD_PIXELS || resized) {
    fs.writeFileSync(path.join(args.out, file), PNG.sync.write(diff));
    const crops = writeCrops(pa, pb, width, height, changedRegions(pa, pb, width, height), file.replace(/\.png$/, ''), width > 1000);
    result.changed.push({ file, pixels, resized, before: [a.width, a.height], after: [b.width, b.height], crops });
  } else {
    result.unchanged.push({ file });
  }
}
for (const file of before) if (!after.includes(file)) result.removed.push({ file });

fs.writeFileSync(path.join(args.out, 'summary.json'), JSON.stringify(result, null, 2));
console.log(`changed ${result.changed.length}, added ${result.added.length}, removed ${result.removed.length}, unchanged ${result.unchanged.length}`);
for (const c of result.changed) console.log(`  ${c.file}: ${c.pixels} px${c.resized ? ` (size ${c.before.join('x')} -> ${c.after.join('x')})` : ''}, ${c.crops.length} region(s)`);
