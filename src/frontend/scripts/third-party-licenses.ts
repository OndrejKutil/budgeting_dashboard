/**
 * The notices of the libraries the app ships. Most of their licences ask for the notice to travel
 * with copies, and the minified bundle drops it, so it is read from node_modules and offered twice:
 * the /licences page (through `virtual:third-party-licenses`) and /third-party-licenses.txt.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

interface LockEntry { version?: string; license?: string; dev?: boolean; optional?: boolean }

export interface Library { name: string; version: string; licence: string; notice: string }

const VIRTUAL_ID = 'virtual:third-party-licenses';
const TEXT_FILE = 'third-party-licenses.txt';

export function collectLicenses(root: string): Library[] {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, LockEntry>;
  };
  const libraries = new Map<string, Library>();
  for (const [location, entry] of Object.entries(lock.packages)) {
    const folder = path.join(root, location);
    // "" is this app itself; dev packages never reach the browser.
    if (!location || entry.dev || !existsSync(folder)) continue;
    const name = location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const version = entry.version ?? '';
    const notices = readdirSync(folder)
      .filter((file) => /^(licen[cs]e|copying|notice)/i.test(file))
      .sort()
      .map((file) => readFileSync(path.join(folder, file), 'utf8').trim());
    // The lockfile leaves some out that the package's own manifest names.
    const manifest = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8')) as { license?: string };
    libraries.set(`${name} ${version}`, {
      name,
      version,
      licence: entry.license ?? manifest.license ?? 'see notice',
      notice: notices.join('\n\n') || 'The package ships no licence file.',
    });
  }
  return [...libraries.keys()].sort().map((key) => libraries.get(key)!);
}

function asText(libraries: Library[]): string {
  return libraries
    .map((library) => `${library.name} ${library.version} (${library.licence})\n\n${library.notice}`)
    .join(`\n\n${'-'.repeat(80)}\n\n`) + '\n';
}

export function thirdPartyLicenses(root: string): Plugin {
  return {
    name: 'third-party-licenses',
    resolveId(id) {
      return id === VIRTUAL_ID ? `\0${VIRTUAL_ID}` : undefined;
    },
    load(id) {
      return id === `\0${VIRTUAL_ID}` ? `export default ${JSON.stringify(collectLicenses(root))};` : undefined;
    },
    // The build writes the text file; the dev server has to answer for it.
    configureServer(server) {
      server.middlewares.use(`/${TEXT_FILE}`, (_request, response) => {
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end(asText(collectLicenses(root)));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: TEXT_FILE, source: asText(collectLicenses(root)) });
    },
  };
}
