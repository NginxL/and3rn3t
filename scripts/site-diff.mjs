/**
 * What a pull request does to the published site (#450): compares two builds of dist-site/ (the
 * base branch and the PR, each from `pnpm build:site`) and writes one Markdown comment.
 *
 *   - published files and their total size, gzipped
 *   - each page's first load: its HTML plus the stylesheets and scripts it names and every
 *     module those reach by static import (a dynamic import() is not first load), gzipped
 *   - files added, removed and changed
 *   - CSP hashes added and removed (the CSP is in _headers and ships with the deploy)
 *
 * site-diff.yml runs it on every pull request and keeps one comment up to date. No dependencies,
 * so the workflow needs no install.
 *
 * Usage: node scripts/site-diff.mjs <base dist-site> <head dist-site>
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The comment's first line: how the workflow finds the comment to update. */
export const MARKER = '<!-- site-diff -->';
const LIST_LIMIT = 20;

/** Every file under `dir`, as site paths ("/posts/x/index.html"). */
function walk(dir, root = dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path, root);
    return [`/${relative(root, path).split(sep).join('/')}`];
  });
}

/**
 * @param {string} dir - a dist-site/ build
 * @returns {Map<string, Buffer>}
 */
export function readSite(dir) {
  return new Map(walk(dir).map(path => [path, readFileSync(join(dir, path.slice(1)))]));
}

const gzipSize = buffer => gzipSync(buffer, { level: 9 }).length;
const digest = buffer => createHash('sha256').update(buffer).digest('hex');

/** The site paths a page names: stylesheets, scripts and module preloads on this origin. */
export function pageAssets(html) {
  const found = new Set();
  for (const match of html.matchAll(/<script\b[^>]*\ssrc="(\/[^"/][^"]*)"/g)) found.add(match[1]);
  for (const match of html.matchAll(/<link\b[^>]*>/g)) {
    const tag = match[0];
    if (!/\srel="(stylesheet|modulepreload)"/.test(tag)) continue;
    const href = /\shref="(\/[^"/][^"]*)"/.exec(tag)?.[1];
    if (href) found.add(href);
  }
  return [...found].map(path => path.split(/[?#]/)[0]);
}

/** The modules a script reaches by static import, resolved to site paths. */
export function staticImports(source, from) {
  const specifiers = [
    ...source.matchAll(/\bimport\s+(?:[\w*{}\s,$]+\s+from\s+)?['"](\.{1,2}\/[^'"]+|\/[^'"]+)['"]/g),
    ...source.matchAll(/\bexport\s+[\w*{}\s,$]+\s+from\s+['"](\.{1,2}\/[^'"]+|\/[^'"]+)['"]/g),
  ].map(match => match[1]);
  return specifiers.map(spec =>
    spec.startsWith('/') ? spec : posix.normalize(posix.join(posix.dirname(from), spec))
  );
}

/**
 * A page's first load, gzipped: the HTML, what it names, and every module reached by static
 * import from a script. A file the build doesn't have is skipped (it is check:refs' job).
 * @param {Map<string, Buffer>} site
 * @param {string} page
 */
export function firstLoad(site, page) {
  const seen = new Set([page]);
  const queue = pageAssets(site.get(page).toString('utf8'));
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path) || !site.has(path)) continue;
    seen.add(path);
    if (path.endsWith('.js')) queue.push(...staticImports(site.get(path).toString('utf8'), path));
  }
  let bytes = 0;
  for (const path of seen) bytes += gzipSize(site.get(path));
  return { bytes, files: seen.size };
}

/** The CSP's hash sources in a build's _headers. */
export function cspHashes(site) {
  const headers = site.get('/_headers')?.toString('utf8') ?? '';
  return new Set(headers.match(/'sha(?:256|384|512)-[A-Za-z0-9+/=]+'/g) ?? []);
}

/**
 * @param {Map<string, Buffer>} base
 * @param {Map<string, Buffer>} head
 */
export function diffSites(base, head) {
  const added = [...head.keys()].filter(path => !base.has(path)).sort();
  const removed = [...base.keys()].filter(path => !head.has(path)).sort();
  const changed = [...head.keys()]
    .filter(path => base.has(path) && digest(base.get(path)) !== digest(head.get(path)))
    .sort();

  const total = site => [...site.values()].reduce((sum, buffer) => sum + gzipSize(buffer), 0);
  const pages = [...head.keys()].filter(path => path.endsWith('.html')).sort();
  const pageChanges = pages
    .map(page => ({
      page,
      before: base.has(page) ? firstLoad(base, page).bytes : null,
      after: firstLoad(head, page).bytes,
    }))
    .filter(({ before, after }) => before !== after);

  const baseCsp = cspHashes(base);
  const headCsp = cspHashes(head);
  return {
    files: { before: base.size, after: head.size },
    size: { before: total(base), after: total(head) },
    added,
    removed,
    changed,
    pages: pageChanges,
    csp: {
      added: [...headCsp].filter(hash => !baseCsp.has(hash)).sort(),
      removed: [...baseCsp].filter(hash => !headCsp.has(hash)).sort(),
    },
  };
}

const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
/** A change: bytes below 1 KB (a "+0.0 KB" says nothing), else KB. */
const delta = bytes => {
  if (bytes === 0) return '±0';
  const sign = bytes > 0 ? '+' : '−';
  const size = Math.abs(bytes);
  return `${sign}${size < 1024 ? `${size} B` : kb(size)}`;
};
const pageName = path => path.replace(/index\.html$/, '') || '/';

function fileList(title, paths) {
  if (!paths.length) return '';
  const shown = paths.slice(0, LIST_LIMIT).map(path => `- \`${path}\``);
  if (paths.length > LIST_LIMIT) shown.push(`- …and ${paths.length - LIST_LIMIT} more`);
  return `<details><summary>${title} (${paths.length})</summary>\n\n${shown.join('\n')}\n\n</details>`;
}

const PAGE_ROWS = 5;
const change = page => (page.before === null ? page.after : page.after - page.before);

function pageTable(pages) {
  if (!pages.length) return '';
  // Largest change first; a change to the shared head or footer moves every page about alike, so
  // past the first few the rest are one row with the range of their changes
  const sorted = [...pages].sort((a, b) => Math.abs(change(b)) - Math.abs(change(a)));
  const rows = sorted
    .slice(0, PAGE_ROWS)
    .map(({ page, before, after }) =>
      before === null
        ? `| \`${pageName(page)}\` | new | ${kb(after)} | |`
        : `| \`${pageName(page)}\` | ${kb(before)} | ${kb(after)} | ${delta(after - before)} |`
    );
  const rest = sorted.slice(PAGE_ROWS);
  if (rest.length) {
    const changes = rest.map(change);
    const low = delta(Math.min(...changes));
    const high = delta(Math.max(...changes));
    rows.push(`| ${rest.length} more pages | | | ${low === high ? low : `${low} to ${high}`} |`);
  }
  return [
    '**First load per page**: the HTML, its stylesheets and scripts, and the modules they import statically, gzipped. Only pages that changed are listed.',
    ['| Page | `main` | this PR | change |', '|---|---:|---:|---:|', ...rows].join('\n'),
  ].join('\n\n');
}

function cspBlock(csp) {
  if (!csp.added.length && !csp.removed.length) return 'No CSP hash changed.';
  return [
    '**CSP hashes changed.** The policy ships in `_headers` with this deploy, so no zone apply is needed. Check that each new hash is an inline script or style you meant to add.',
    [
      ...csp.added.map(hash => `- added \`${hash}\``),
      ...csp.removed.map(hash => `- removed \`${hash}\``),
    ].join('\n'),
  ].join('\n\n');
}

/**
 * The comment, in Markdown.
 * @param {ReturnType<typeof diffSites>} diff
 * @returns {string}
 */
export function renderComment(diff) {
  const heading = `${MARKER}\n### What this PR does to the published site`;
  const unchanged = !diff.added.length && !diff.removed.length && !diff.changed.length;
  if (unchanged) return `${heading}\n\nNo change to the published site: nothing to deploy.\n`;

  const summary = [
    '| | `main` | this PR | change |',
    '|---|---:|---:|---:|',
    `| Published files | ${diff.files.before} | ${diff.files.after} | ${diff.files.after - diff.files.before === 0 ? '±0' : `${diff.files.after > diff.files.before ? '+' : '−'}${Math.abs(diff.files.after - diff.files.before)}`} |`,
    `| Total size, gzipped | ${kb(diff.size.before)} | ${kb(diff.size.after)} | ${delta(diff.size.after - diff.size.before)} |`,
  ].join('\n');

  const blocks = [
    heading,
    summary,
    pageTable(diff.pages),
    cspBlock(diff.csp),
    fileList('Files added', diff.added),
    fileList('Files removed', diff.removed),
    fileList('Files changed', diff.changed),
  ];
  return `${blocks.filter(Boolean).join('\n\n')}\n`;
}

function main() {
  const [baseDir, headDir] = process.argv.slice(2);
  if (!baseDir || !headDir) {
    console.error('Usage: node scripts/site-diff.mjs <base dist-site> <head dist-site>');
    process.exitCode = 2;
    return;
  }
  process.stdout.write(renderComment(diffSites(readSite(baseDir), readSite(headDir))));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
