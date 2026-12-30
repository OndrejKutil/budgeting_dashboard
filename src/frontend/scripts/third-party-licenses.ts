/**
 * Writes /third-party-licenses.txt into the build: most of the libraries' licences ask for their
 * notice to travel with copies, and the minified bundle drops it.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

interface LockEntry { version?: string; license?: string; dev?: boolean; optional?: boolean }

export function collectLicenses(root: string): string {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, LockEntry>;
  };
  const sections = new Map<string, string>();
  for (const [location, entry] of Object.entries(lock.packages)) {
    const folder = path.join(root, location);
    // "" is this app itself; dev packages never reach the browser.
    if (!location || entry.dev || !existsSync(folder)) continue;
    const name = location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const notices = readdirSync(folder)
      .filter((file) => /^(licen[cs]e|copying|notice)/i.test(file))
      .sort()
      .map((file) => readFileSync(path.join(folder, file), 'utf8').trim());
    const title = `${name} ${entry.version} (${entry.license ?? 'see notice'})`;
    sections.set(title, `${title}\n\n${notices.join('\n\n') || 'The package ships no licence file.'}`);
  }
  return [...sections.keys()].sort().map((key) => sections.get(key)).join(`\n\n${'-'.repeat(80)}\n\n`) + '\n';
}

export function thirdPartyLicenses(root: string): Plugin {
  return {
    name: 'third-party-licenses',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'third-party-licenses.txt', source: collectLicenses(root) });
    },
  };
}
