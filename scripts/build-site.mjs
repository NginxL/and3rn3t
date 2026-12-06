/**
 * Build the site for Workers Static Assets (#414): copy what the site publishes (PUBLISHED in
 * scripts/site-files.mjs) into dist-site/, stamp the service worker's build id, and write the
 * `_headers` file. That file carries the headers the zone's Transform Rules sent on GitHub Pages
 * (scripts/zone-headers.mjs), so the CSP hashes ship in the same deploy as the pages they cover.
 *
 * Run by deploy-site.yml before `wrangler deploy`, which uploads dist-site/ ([assets] in
 * wrangler.toml).
 *
 * Usage: pnpm build:site
 */

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLISHED } from './site-files.mjs';
import { buildCsp, inlineHashes, LINK_HEADER, SECURITY_HEADERS } from './zone-headers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_DIR = 'dist-site';

/** `_headers` allows 2,000 characters a line (Workers Static Assets limits). */
export const MAX_HEADERS_LINE = 2000;

/** The Worker's own address serves the site too; only andernet.dev should be indexed. */
export const WORKERS_DEV = 'https://and3rn3t-portfolio.andernet.workers.dev';

/** Pages that get the Link header (RFC 8288: where agents find the API and the guide). */
const PAGES = ['/', '/posts/*', '/projects/*', '/status/*', '/lab/*'];

/** Never published, whatever the list says: a pattern that grows must not ship these. */
const NEVER = [/(^|\/)package\.json$/, /\.config\.[cm]?js$/, /^(tests|worker|scripts)\//];

const walk = dir =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

/**
 * The files to publish, as repo-relative paths.
 * @param {string} root
 * @returns {string[]}
 */
export function publishedFiles(root) {
  const files = [];
  for (const pattern of PUBLISHED) {
    const name = pattern.replace(/^\//, '').replace(/\/$/, '');
    // GitHub Pages reads CNAME; Workers serves the custom route, so it has no use for it
    if (name === 'CNAME') continue;
    if (name.startsWith('*')) {
      const suffix = name.slice(1);
      files.push(...readdirSync(root).filter(file => file.endsWith(suffix)));
    } else if (pattern.endsWith('/')) {
      if (existsSync(join(root, name))) {
        files.push(...walk(join(root, name)).map(path => relative(root, path)));
      }
    } else if (existsSync(join(root, name))) {
      files.push(name);
    }
  }
  return files.sort();
}

/**
 * The service worker's build id: a hash of what it serves cache-first (code, styles, pages,
 * fonts, icons, images), not of the commit. A data-only deploy (*.json, og/, posts/) then keeps
 * the same worker and caches, and any code change gets new ones.
 * @param {string} dir
 * @returns {string} twelve hex characters
 */
export function buildId(dir) {
  const files = walk(dir)
    .map(path => relative(dir, path))
    .filter(
      file =>
        (/\.(js|css|html|wasm)$/.test(file) || /^(fonts|icons|images)\//.test(file)) &&
        !/^(posts|og)\//.test(file)
    )
    .sort();
  const outer = createHash('sha256');
  for (const file of files) {
    const inner = createHash('sha256')
      .update(readFileSync(join(dir, file)))
      .digest('hex');
    outer.update(`${inner}  ./${file}\n`);
  }
  return outer.digest('hex').slice(0, 12);
}

/**
 * The `_headers` file.
 * @param {{ scripts: string[], styles: string[] }} hashes
 * @returns {string}
 */
export function headersFile(hashes) {
  const lines = ['/*'];
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) lines.push(`  ${name}: ${value}`);
  // On every response, so the not-found page (served at the missing path) carries it too. A
  // browser applies a CSP only to documents and workers.
  lines.push(`  content-security-policy-report-only: ${buildCsp(hashes)}`);
  for (const page of PAGES) lines.push('', page, `  link: ${LINK_HEADER}`);
  lines.push('', `${WORKERS_DEV}/*`, '  x-robots-tag: noindex');
  const tooLong = lines.find(line => line.length > MAX_HEADERS_LINE);
  if (tooLong) {
    throw new Error(
      `a _headers line is over ${MAX_HEADERS_LINE} characters: ${tooLong.slice(0, 60)}…`
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Build dist-site/ from the repository at `root`. */
export function buildSite(root = ROOT) {
  const out = join(root, OUT_DIR);
  const files = publishedFiles(root);
  const leaked = files.filter(file => NEVER.some(pattern => pattern.test(file)));
  if (leaked.length > 0) throw new Error(`should not be published: ${leaked.join(', ')}`);
  for (const required of ['index.html', '404.html', 'offline.html', 'sw.js', 'main.js']) {
    if (!files.includes(required)) throw new Error(`missing from the site: ${required}`);
  }

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  for (const file of files) cpSync(join(root, file), join(out, file));

  const id = buildId(out);
  const sw = join(out, 'sw.js');
  writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD_SHA__', id));
  writeFileSync(join(out, '_headers'), headersFile(inlineHashes(root)));
  return { files: files.length, id };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, id } = buildSite();
  console.log(`${OUT_DIR}: ${files} files, service worker build id ${id}`);
}
