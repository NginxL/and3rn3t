/**
 * The tech radar (#454): what is actually in use across every public and3rn3t repository, from
 * the dependency files themselves, written to data/radar.json. scripts/generate-site.mjs renders
 * /radar/ from it.
 *
 * One paged GraphQL query reads each repository's package.json, pyproject.toml,
 * requirements.txt, Cargo.toml and Package.swift at HEAD (no clone, a few API calls in all).
 *
 * Packages of one family count as one entry (`@radix-ui/*` is Radix UI, `react-dom` is React).
 * Quadrants are where an entry is used: web libraries (npm `dependencies`), web tooling (npm
 * `devDependencies`), Python, and Rust and Swift. Rings come from the repositories that use it,
 * where an active repository is one not archived with a commit in the last 180 days:
 *   adopt   in 3 or more active repositories
 *   trial   in 1 or 2 of them
 *   assess  in none of them, but in a repository not archived with a commit in the last year
 *   hold    only in archived repositories or ones untouched for over a year
 * Activity is the default branch's last commit, not pushedAt, which archiving a repository bumps.
 * data/radar-overrides.json can hide an entry or pin its ring; it always wins.
 *
 * The daily data workflow runs it. Usage: GITHUB_TOKEN=... node scripts/update-radar.mjs
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN = 'and3rn3t';
export const RADAR_FILE = join(ROOT, 'data', 'radar.json');
const OVERRIDES_FILE = join(ROOT, 'data', 'radar-overrides.json');

export const QUADRANTS = ['Web libraries', 'Web tooling', 'Python', 'Rust and Swift'];
export const RINGS = ['adopt', 'trial', 'assess', 'hold'];
/**
 * Entries per ring in each quadrant, the most used first: a radar of 400 blips says nothing, and
 * one cut for the whole quadrant would leave only adopt, where what was dropped is as telling.
 */
export const RING_LIMITS = { adopt: 8, trial: 4, assess: 3, hold: 3 };
const DAY_MS = 86_400_000;

/**
 * Families: packages that are one technology on the radar. Each rule is [entry, test]; the first
 * that matches names the entry. A package no rule matches is its own entry.
 */
const FAMILIES = [
  ['React', name => name === 'react' || name === 'react-dom'],
  ['Radix UI', name => name.startsWith('@radix-ui/')],
  ['Tailwind CSS', name => name === 'tailwindcss' || name.startsWith('@tailwindcss/')],
  ['Testing Library', name => name.startsWith('@testing-library/')],
  [
    'ESLint',
    name =>
      name === 'eslint' ||
      name === 'typescript-eslint' ||
      /^(@eslint\/|@typescript-eslint\/|eslint-plugin-|eslint-config-)/.test(name),
  ],
  ['Vitest', name => name === 'vitest' || name.startsWith('@vitest/')],
  ['Vite', name => name === 'vite' || name.startsWith('@vitejs/')],
  ['Capacitor', name => name.startsWith('@capacitor/')],
  ['commitlint', name => name.startsWith('@commitlint/')],
  ['Playwright', name => name === 'playwright' || name === '@playwright/test'],
  ['Cloudflare Workers', name => name === 'wrangler' || name.startsWith('@cloudflare/')],
  ['pytest', name => name === 'pytest' || name.startsWith('pytest-')],
  ['Jupyter', name => name === 'jupyter' || name === 'ipykernel' || name.startsWith('jupyterlab')],
  ['Flask', name => name === 'flask' || name.startsWith('flask-')],
  ['serde', name => name === 'serde' || name.startsWith('serde_') || name.startsWith('serde-')],
  [
    'wasm-bindgen',
    name => name.startsWith('wasm-bindgen') || name === 'js-sys' || name === 'web-sys',
  ],
];

/** The radar entry a package belongs to. */
export const familyOf = name => FAMILIES.find(([, test]) => test(name))?.[0] ?? name;

/** A real package name, not `.`, a path or a URL left over from a requirements line. */
const isPackageName = name => /^@?[a-z0-9][\w.@/-]*$/i.test(name) && !name.includes('://');

// ── Parsers: just enough of each format to list the dependency names ────────────────────────────

/** A requirement string ("httpx[http2]>=0.27; python_version>'3.9'") as its package name. */
export const requirementName = spec =>
  spec
    .trim()
    .split(/[\s<>=!~;[(@]/, 1)[0]
    .toLowerCase()
    .replaceAll('_', '-');

/** @returns {{ runtime: string[], dev: string[] }} */
export function parsePackageJson(text) {
  try {
    const pkg = JSON.parse(text);
    return {
      runtime: Object.keys(pkg.dependencies ?? {}),
      dev: Object.keys(pkg.devDependencies ?? {}),
    };
  } catch {
    return { runtime: [], dev: [] };
  }
}

/**
 * The sections of a TOML file as `name → lines`. Not a TOML parser: enough to read dependency
 * tables and arrays of strings.
 */
function tomlSections(text) {
  const sections = new Map([['', []]]);
  let current = '';
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    const header = /^\s*\[\[?([^\]]+)\]\]?\s*$/.exec(line);
    if (header) {
      current = header[1].trim();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    sections.get(current).push(line);
  }
  return sections;
}

/**
 * The quoted strings of `key = [ ... ]` (over several lines) in some lines. Scans for the closing
 * bracket outside quotes, so "httpx[http2]" does not end the array.
 */
function tomlArray(lines, key) {
  const text = lines.join('\n');
  const open = new RegExp(`^\\s*${key}\\s*=\\s*\\[`, 'm').exec(text);
  if (!open) return [];
  const strings = [];
  let quote = null;
  let current = '';
  for (const char of text.slice(open.index + open[0].length)) {
    if (quote) {
      if (char === quote) {
        strings.push(current);
        quote = null;
        current = '';
      } else current += char;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ']') break;
  }
  return strings;
}

/** The keys of a `[table]`. */
const tomlKeys = lines =>
  lines.map(line => /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(line)?.[1]).filter(Boolean);

/** @returns {string[]} */
export function parsePyproject(text) {
  const sections = tomlSections(text);
  const names = [...tomlArray(sections.get('project') ?? [], 'dependencies')];
  for (const [name, lines] of sections) {
    if (name === 'project.optional-dependencies' || name === 'dependency-groups') {
      names.push(...lines.flatMap(line => [...line.matchAll(/["']([^"']+)["']/g)].map(m => m[1])));
    }
    if (/^tool\.poetry(\.group\.[^.]+)?\.(dev-)?dependencies$/.test(name)) {
      names.push(...tomlKeys(lines).filter(key => key !== 'python'));
    }
  }
  return names.map(requirementName).filter(Boolean);
}

/** @returns {string[]} */
export const parseRequirements = text =>
  text
    .split('\n')
    .map(line => line.replace(/#.*$/, '').trim())
    .filter(line => line && !line.startsWith('-'))
    .map(requirementName)
    .filter(Boolean);

/** @returns {string[]} */
export function parseCargo(text) {
  const sections = tomlSections(text);
  return [...sections]
    .filter(([name]) => /(^|\.)(dev-|build-)?dependencies$/.test(name))
    .flatMap(([, lines]) => tomlKeys(lines));
}

/** @returns {string[]} the package names, from each `.package(url: ...)` */
export const parsePackageSwift = text =>
  [...text.matchAll(/\.package\(\s*(?:name:\s*"[^"]*",\s*)?url:\s*"([^"]+)"/g)].map(m =>
    m[1]
      .replace(/\.git$/, '')
      .split('/')
      .pop()
      .toLowerCase()
  );

// ── From repositories to rings ──────────────────────────────────────────────────────────────────

/**
 * Every dependency each repository uses, with the quadrant it is used in.
 * @param {{ name: string, pushedAt: string, files: Record<string, string | null> }} repo
 * @returns {{ name: string, quadrant: string }[]}
 */
export function repoDependencies(repo) {
  const found = [];
  const add = (names, quadrant) => names.forEach(name => found.push({ name, quadrant }));
  if (repo.files.packageJson) {
    const { runtime, dev } = parsePackageJson(repo.files.packageJson);
    add(runtime, 'Web libraries');
    add(dev, 'Web tooling');
  }
  if (repo.files.pyproject) add(parsePyproject(repo.files.pyproject), 'Python');
  if (repo.files.requirements) add(parseRequirements(repo.files.requirements), 'Python');
  if (repo.files.cargo) add(parseCargo(repo.files.cargo), 'Rust and Swift');
  if (repo.files.packageSwift) add(parsePackageSwift(repo.files.packageSwift), 'Rust and Swift');
  // One entry per family and quadrant
  const entries = found
    .filter(dep => isPackageName(dep.name) && !dep.name.startsWith('@types/'))
    .map(dep => ({ name: familyOf(dep.name), quadrant: dep.quadrant }));
  return [...new Map(entries.map(dep => [`${dep.quadrant}|${dep.name}`, dep])).values()];
}

/**
 * @param {{ name: string, committedAt: string, archived: boolean, files: object }[]} repos
 * @param {{ hide?: string[], pin?: Record<string, string> }} overrides
 * @param {Date} now
 */
export function buildRadar(repos, overrides, now) {
  const hidden = new Set(overrides.hide ?? []);
  const age = repo => (now.getTime() - Date.parse(repo.committedAt)) / DAY_MS;
  const isActive = repo => !repo.archived && age(repo) <= 180;
  const isRecent = repo => !repo.archived && age(repo) <= 365;

  /** name → { quadrants: Map(quadrant → count), repos: Map(repo name → repo) } */
  const uses = new Map();
  for (const repo of repos) {
    for (const dep of repoDependencies(repo)) {
      if (hidden.has(dep.name)) continue;
      const entry = uses.get(dep.name) ?? { quadrants: new Map(), repos: new Map() };
      entry.quadrants.set(dep.quadrant, (entry.quadrants.get(dep.quadrant) ?? 0) + 1);
      entry.repos.set(repo.name, repo);
      uses.set(dep.name, entry);
    }
  }

  const blips = [...uses].map(([name, entry]) => {
    const using = [...entry.repos.values()];
    const active = using.filter(isActive).length;
    const lastYear = using.some(isRecent);
    const computed = active >= 3 ? 'adopt' : active >= 1 ? 'trial' : lastYear ? 'assess' : 'hold';
    const pinned = overrides.pin?.[name];
    // The quadrant it is used in most; on a tie, the earlier quadrant
    const quadrant = [...entry.quadrants].sort(
      (a, b) => b[1] - a[1] || QUADRANTS.indexOf(a[0]) - QUADRANTS.indexOf(b[0])
    )[0][0];
    return {
      name,
      quadrant,
      ring: RINGS.includes(pinned) ? pinned : computed,
      pinned: RINGS.includes(pinned),
      repos: using.map(repo => repo.name).sort(),
      activeRepos: active,
    };
  });

  // Most used now, then most used ever
  const order = (a, b) =>
    b.activeRepos - a.activeRepos ||
    b.repos.length - a.repos.length ||
    a.name.localeCompare(b.name);
  return QUADRANTS.flatMap(quadrant =>
    RINGS.flatMap(ring =>
      blips
        .filter(blip => blip.quadrant === quadrant && blip.ring === ring)
        .sort(order)
        .slice(0, RING_LIMITS[ring])
    )
  );
}

// ── GitHub ──────────────────────────────────────────────────────────────────────────────────────

const FILES = {
  packageJson: 'package.json',
  pyproject: 'pyproject.toml',
  requirements: 'requirements.txt',
  cargo: 'Cargo.toml',
  packageSwift: 'Package.swift',
};

const QUERY = `query ($login: String!, $after: String) {
  user(login: $login) {
    repositories(first: 50, after: $after, privacy: PUBLIC, isFork: false, ownerAffiliations: OWNER) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name isArchived
        defaultBranchRef { target { ... on Commit { committedDate } } }
        ${Object.entries(FILES)
          .map(
            ([key, path]) => `${key}: object(expression: "HEAD:${path}") { ... on Blob { text } }`
          )
          .join('\n        ')}
      }
    }
  }
}`;

async function fetchRepos(token) {
  const repos = [];
  let after = null;
  for (let page = 0; page < 10; page += 1) {
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'andernet-radar',
      },
      body: JSON.stringify({ query: QUERY, variables: { login: LOGIN, after } }),
    });
    const body = await response.json();
    if (!response.ok || body.errors) {
      throw new Error(
        `GitHub GraphQL failed (${response.status}): ${JSON.stringify(body.errors ?? body)}`
      );
    }
    const { nodes, pageInfo } = body.data.user.repositories;
    for (const node of nodes) {
      repos.push({
        name: node.name,
        committedAt: node.defaultBranchRef?.target?.committedDate ?? '1970-01-01T00:00:00Z',
        archived: node.isArchived,
        files: Object.fromEntries(Object.keys(FILES).map(key => [key, node[key]?.text ?? null])),
      });
    }
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  return repos;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const overrides = existsSync(OVERRIDES_FILE)
    ? JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8'))
    : {};
  const repos = await fetchRepos(token);
  // Rings are relative to the day the data was collected, so the file changes only when it must:
  // the date is the newest commit across the repositories, not the time of the run
  const asOf =
    repos
      .map(repo => repo.committedAt)
      .sort()
      .at(-1)
      ?.slice(0, 10) ?? '1970-01-01';
  const blips = buildRadar(repos, overrides, new Date(`${asOf}T00:00:00Z`));
  writeFileSync(
    RADAR_FILE,
    `${JSON.stringify({ asOf, repositories: repos.length, blips }, null, 2)}\n`
  );
  console.log(
    `update-radar: ${blips.length} entries from ${repos.length} repositories (as of ${asOf})`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
