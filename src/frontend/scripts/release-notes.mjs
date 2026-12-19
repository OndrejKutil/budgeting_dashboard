// Prints one release from src/content/changelog.ts as Markdown, for a GitHub Release's notes.
//   node scripts/release-notes.mjs            the newest release
//   node scripts/release-notes.mjs 3.6.0      a given version
// Needs Node 22.18 or later (reads the .ts file directly).
import { CHANGELOG } from '../src/content/changelog.ts';

const wanted = process.argv[2]?.replace(/^v/, '');
const release = wanted ? CHANGELOG.find((r) => r.version === wanted) : CHANGELOG[0];
if (!release) {
  console.error(`No release ${wanted} in the changelog.`);
  process.exit(1);
}

const LABEL = { new: 'New', improved: 'Improved', fixed: 'Fixed' };
const lines = [`## ${release.title}`, ''];
for (const kind of ['new', 'improved', 'fixed']) {
  const items = release.changes.filter((c) => c.kind === kind);
  if (!items.length) continue;
  lines.push(`### ${LABEL[kind]}`, ...items.map((c) => `- ${c.text}`), '');
}
lines.push(`All updates: https://budget.ondrejkutil.com/changelog`);
console.log(lines.join('\n'));
