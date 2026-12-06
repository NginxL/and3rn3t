#!/usr/bin/env node
/**
 * Open an issue when the daily real-browser check (worker/browser-check.js) found a regression:
 * a page that did not load, a policy violation, a console error, slow main content, a jumpy layout,
 * a home page not restored from the back/forward cache, or a check that has stopped running.
 *
 * Reads the latest run from /api/stats. One issue at a time: while one with the title below is
 * open, nothing new is opened (closing it means "fixed", and the next regression opens another).
 * Report only: the run never fails, the issue is the alert.
 *
 * The rules match browserPageProblems in modules/status-page.js, which the status page uses
 * (tests/unit/check-browser.test.js checks that the two agree).
 *
 * Usage:
 *   node scripts/check-browser.mjs [url]             dry run: print the problems, open nothing
 *   node scripts/check-browser.mjs [url] --create    open the issue (needs GH_TOKEN and gh)
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DEFAULT_URL = 'https://andernet.dev';
export const ISSUE_TITLE = 'Real-browser check found a regression';
/** The check runs daily: older than this, a run was missed. */
export const MAX_AGE_HOURS = 36;
const LCP_LIMIT_MS = 2500;
const CLS_LIMIT = 0.1;
const PAGE_NAMES = { home: 'Home page', post: 'Newest post', status: 'Status page' };

/** "2026-11-13 00:30:54" (UTC, no zone) or an ISO string, as a Date; null if it is neither. */
export function parseUtc(text) {
  if (typeof text !== 'string' || !text) return null;
  const iso = /Z|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * What went wrong on one page, in words; empty when nothing did.
 * @param {{ ok: boolean, csp: number, errors: number, lcpMs: number | null, cls: number | null, bfcache: boolean | null }} page
 * @returns {string[]}
 */
export function pageProblems(page) {
  if (!page.ok) return ['did not load'];
  const problems = [];
  if (page.csp > 0) problems.push(`${page.csp} policy violation${page.csp === 1 ? '' : 's'}`);
  if (page.errors > 0) problems.push(`${page.errors} console error${page.errors === 1 ? '' : 's'}`);
  if (page.lcpMs > LCP_LIMIT_MS) problems.push(`slow main content (LCP ${page.lcpMs} ms)`);
  if (page.cls > CLS_LIMIT) problems.push(`layout shift ${page.cls}`);
  if (page.bfcache === false) problems.push('not restored from the back/forward cache');
  return problems;
}

/**
 * The problems in the latest run, one line each. A missing section or a check that has never run
 * is not a regression (the status page shows it); a check that stopped is.
 * @param {object | null} stats - /api/stats
 * @param {Date} [now]
 * @returns {{ problems: string[], summary: string }}
 */
export function evaluateBrowserCheck(stats, now = new Date()) {
  const check = stats?.browserCheck;
  if (!check) return { problems: [], summary: '/api/stats has no browser check section' };
  const at = parseUtc(check.at);
  if (!at || !check.pages?.length) return { problems: [], summary: 'no check recorded yet' };

  const problems = [];
  const hours = Math.floor((now.getTime() - at.getTime()) / 3_600_000);
  if (hours >= MAX_AGE_HOURS) {
    problems.push(`the check has not run for ${hours} hours (last run ${check.at} UTC)`);
  }
  for (const page of check.pages) {
    for (const problem of pageProblems(page)) {
      problems.push(`${PAGE_NAMES[page.page] ?? page.page}: ${problem}`);
    }
  }
  return { problems, summary: `last run ${check.at} UTC, ${hours} hours ago` };
}

/** The issue body: the problems, the whole run, and where to look. */
export function issueBody(stats, problems) {
  const rows = (stats?.browserCheck?.pages ?? []).map(
    page =>
      `| ${PAGE_NAMES[page.page] ?? page.page} | ${page.ok ? 'yes' : 'no'} | ${page.csp} | ${page.errors} | ${page.lcpMs ?? '-'} | ${page.cls ?? '-'} | ${page.bfcache === null ? '-' : page.bfcache ? 'yes' : 'no'} |`
  );
  return [
    `The daily real-browser check (\`worker/browser-check.js\`, run ${stats?.browserCheck?.at ?? 'unknown'} UTC) found:`,
    problems.map(problem => `- ${problem}`).join('\n'),
    [
      '| Page | Loaded | Policy violations | Console errors | LCP ms | Layout shift | Back/forward cache |',
      '|---|---|---|---|---|---|---|',
      ...rows,
    ].join('\n'),
    'The run logs each page as a `browser_check` event in Workers Logs (the Worker `and3rn3t-portfolio`), and `/status/` shows the latest run. A policy violation or console error that the check browser causes and visitors do not (a Browser Run quirk) is worth a note here before closing. Close this issue once fixed; the next regression opens a new one.',
  ].join('\n\n');
}

/** @typedef {(command: string, args: string[]) => string} CommandRunner */

/** @type {CommandRunner} */
const runCommand = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' });

/**
 * Open the issue unless one is already open.
 * @returns {'opened' | 'would open' | 'already open' | 'nothing to report'}
 */
export function reportRegression({ stats, problems, create, run = runCommand }) {
  if (!problems.length) return 'nothing to report';
  const open = JSON.parse(
    run('gh', [
      'issue',
      'list',
      '--state',
      'open',
      '--search',
      `"${ISSUE_TITLE}" in:title`,
      '--json',
      'title',
    ])
  ).some(issue => issue.title === ISSUE_TITLE);
  if (open) return 'already open';
  if (!create) return 'would open';
  run('gh', ['issue', 'create', '--title', ISSUE_TITLE, '--body', issueBody(stats, problems)]);
  return 'opened';
}

async function fetchStats(url) {
  try {
    const response = await fetch(`${url}/api/stats`, { signal: AbortSignal.timeout(20_000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const url = (args.find(arg => !arg.startsWith('--')) ?? DEFAULT_URL).replace(/\/$/, '');
  const stats = await fetchStats(url);
  const { problems, summary } = evaluateBrowserCheck(stats);
  console.log(`${url}: ${stats ? summary : 'could not read /api/stats'}`);
  for (const problem of problems) console.log(`::warning::${problem}`);
  console.log(`issue: ${reportRegression({ stats, problems, create: args.includes('--create') })}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
