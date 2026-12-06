/**
 * The site's changelog (#451): every merged pull request worth telling a visitor about, written to
 * data/changelog.json. scripts/generate-site.mjs renders /changelog/ and its Atom feed from it.
 *
 * What counts: a PR merged into main by a person (not Renovate, Dependabot or the data workflow),
 * whose title is `feat` (Added), `fix` (Fixed), `perf` (Faster), or has no conventional prefix
 * (Changed). `chore`, `docs`, `refactor`, `ci`, `test`, `build` and `style` stay out, as does a PR
 * labelled `no-changelog`. A `Changelog: <text>` line in the PR body replaces
 * the title with plain words; `Changelog: skip` leaves the PR out.
 *
 * The file is rebuilt in full each run (sorted, no run time), so it changes only when a PR does.
 * The daily data workflow (update-github-data.yml) runs it.
 *
 * Usage: GITHUB_TOKEN=... node scripts/update-changelog.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'and3rn3t/and3rn3t';
export const CHANGELOG_FILE = join(ROOT, 'data', 'changelog.json');

const SECTION = { feat: 'Added', fix: 'Fixed', perf: 'Faster' };
const LEFT_OUT = new Set([
  'chore',
  'docs',
  'refactor',
  'ci',
  'test',
  'build',
  'style',
  'deps',
  'revert',
]);
// Not `dependencies`: the labeler puts it on any PR that touches package.json or the lockfile,
// features included. A dependency bump is a bot's PR, which stays out anyway.
const SKIP_LABELS = new Set(['no-changelog']);

/**
 * One changelog entry from a merged PR, or null when it stays out.
 * @param {{ number: number, title: string, body?: string | null, mergedAt: string, url: string,
 *   author?: { login: string, __typename?: string } | null, labels?: { nodes: { name: string }[] } }} pr
 * @returns {{ number: number, date: string, section: string, text: string, url: string } | null}
 */
export function classify(pr) {
  if (!pr.author || pr.author.__typename === 'Bot' || /\[bot\]$/.test(pr.author.login)) return null;
  if ((pr.labels?.nodes ?? []).some(label => SKIP_LABELS.has(label.name))) return null;

  const override = /^\s*Changelog:\s*(.+?)\s*$/im.exec(pr.body ?? '')?.[1];
  if (override && override.toLowerCase() === 'skip') return null;

  const title = pr.title.trim();
  const conventional = /^([a-z]+)(?:\(([^)]*)\))?!?:\s*(.+)$/i.exec(title);
  const type = conventional?.[1].toLowerCase();
  if (type && LEFT_OUT.has(type)) return null;
  const section = type ? SECTION[type] : 'Changed';
  if (!section) return null;

  // Without a trailing reference that means nothing to a visitor: "(#451)", "(Phase 11.3)",
  // "(13.10 spike, not for deploy)"
  const subject = (conventional?.[3] ?? title).replace(
    /\s*\((?:#\d+|Phase\s[^)]*|\d+(?:\.\d+)+[^)]*)\)\s*$/i,
    ''
  );
  // A capital first letter, unless the first word is code (show_project, check:copy, main.js)
  const firstWord = subject.split(/\s/, 1)[0];
  const sentence = /[_:./`]/.test(firstWord)
    ? subject
    : subject.charAt(0).toUpperCase() + subject.slice(1);
  const text = override ?? sentence;
  return {
    number: pr.number,
    date: pr.mergedAt.slice(0, 10),
    section,
    text: text.slice(0, 200),
    url: `https://github.com/${REPO}/pull/${pr.number}`,
  };
}

const QUERY = `query ($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title body mergedAt url
        author { login __typename }
        labels(first: 20) { nodes { name } }
      }
    }
  }
}`;

async function fetchMerged(token) {
  const prs = [];
  let after = null;
  // GitHub's search stops at 1,000 results; this repo is well under that
  for (let page = 0; page < 10; page += 1) {
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'andernet-changelog',
      },
      body: JSON.stringify({
        query: QUERY,
        variables: { q: `repo:${REPO} is:pr is:merged base:main sort:created-asc`, after },
      }),
    });
    const body = await response.json();
    if (!response.ok || body.errors) {
      throw new Error(
        `GitHub GraphQL failed (${response.status}): ${JSON.stringify(body.errors ?? body)}`
      );
    }
    const { nodes, pageInfo } = body.data.search;
    prs.push(...nodes.filter(node => node?.number));
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  return prs;
}

/** Newest first; same day, higher PR number first. */
export const buildChangelog = prs =>
  prs
    .map(classify)
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number);

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const entries = buildChangelog(await fetchMerged(token));
  mkdirSync(dirname(CHANGELOG_FILE), { recursive: true });
  writeFileSync(CHANGELOG_FILE, `${JSON.stringify({ entries }, null, 2)}\n`);
  console.log(`update-changelog: ${entries.length} entries in data/changelog.json`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
