/**
 * The Lighthouse trend on /status/ (#453): one row per Lighthouse run and form factor, read from
 * the `lighthouse-results` artifacts that the weekly lighthouse.yml and the post-deploy audits in
 * deploy-site.yml upload, appended to lighthouse-history.json. modules/status-page.js draws it.
 *
 * Each artifact holds three runs of the same page (numberOfRuns: 3); the row is the run with the
 * median performance score, the same median the CI assertion uses, so one noisy run can't move the
 * line. Artifacts expire after 90 days, so the file keeps the history they no longer have.
 *
 * The daily data workflow (update-github-data.yml) runs it. It only looks at runs from the last
 * RECENT_DAYS days and skips any run already in the file, so a quiet day costs one or two API calls.
 *
 * Usage: GITHUB_TOKEN=... node scripts/update-lighthouse-history.mjs [--days 90]
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'and3rn3t/and3rn3t';
export const HISTORY_FILE = join(ROOT, 'lighthouse-history.json');
const WORKFLOWS = ['lighthouse.yml', 'deploy-site.yml'];
const RECENT_DAYS = 14;
/** Rows kept per form factor: about a year of weekly runs plus the post-deploy ones. */
export const KEEP = 120;

const score = value => (typeof value === 'number' ? Math.round(value * 100) : null);
const round = (value, digits = 0) =>
  typeof value === 'number' ? Number(value.toFixed(digits)) : null;

/**
 * One row from the runs in one artifact (the parsed Lighthouse reports), or null when there are
 * none for the home page.
 * @param {object[]} reports
 * @param {{ runId: number, sha: string, workflow: string }} source
 */
export function rowFromReports(reports, source) {
  const home = reports.filter(report =>
    /^https:\/\/andernet\.dev\/?$/.test(report.finalDisplayedUrl ?? report.finalUrl ?? '')
  );
  if (!home.length) return null;
  const sorted = [...home].sort(
    (a, b) => (a.categories.performance?.score ?? 0) - (b.categories.performance?.score ?? 0)
  );
  const median = sorted[Math.floor((sorted.length - 1) / 2)];
  const { categories: c, audits: a } = median;
  return {
    date: median.fetchTime.slice(0, 10),
    runId: source.runId,
    sha: source.sha.slice(0, 7),
    workflow: source.workflow,
    formFactor: median.configSettings?.formFactor === 'desktop' ? 'desktop' : 'mobile',
    performance: score(c.performance?.score),
    accessibility: score(c.accessibility?.score),
    bestPractices: score(c['best-practices']?.score),
    seo: score(c.seo?.score),
    lcpMs: round(a['largest-contentful-paint']?.numericValue),
    cls: round(a['cumulative-layout-shift']?.numericValue, 3),
    tbtMs: round(a['total-blocking-time']?.numericValue),
  };
}

/**
 * The file's rows with new ones merged in: one row per run and form factor, oldest first, the last
 * KEEP of each form factor.
 * @param {object[]} existing
 * @param {object[]} added
 */
export function mergeRows(existing, added) {
  const byKey = new Map(existing.map(row => [`${row.runId}-${row.formFactor}`, row]));
  for (const row of added) byKey.set(`${row.runId}-${row.formFactor}`, row);
  const rows = [...byKey.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.runId - b.runId || a.formFactor.localeCompare(b.formFactor)
  );
  return ['desktop', 'mobile']
    .flatMap(form => rows.filter(row => row.formFactor === form).slice(-KEEP))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.runId - b.runId ||
        a.formFactor.localeCompare(b.formFactor)
    );
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const api = async (path, init = {}) => {
    const response = await fetch(`https://api.github.com/${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'andernet-lighthouse-history',
      },
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response;
  };

  let existing = [];
  try {
    existing = JSON.parse(readFileSync(HISTORY_FILE, 'utf8')).runs ?? [];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const known = new Set(existing.map(row => row.runId));
  // --days 90 back-fills from every artifact that hasn't expired yet
  const args = process.argv.slice(2);
  const days = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) : RECENT_DAYS;
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  const added = [];
  const work = mkdtempSync(join(tmpdir(), 'lighthouse-'));
  try {
    for (const workflow of WORKFLOWS) {
      const { workflow_runs: runs } = await (
        await api(
          `repos/${REPO}/actions/workflows/${workflow}/runs?status=completed&created=>=${since}&per_page=100`
        )
      ).json();
      for (const run of runs) {
        if (known.has(run.id)) continue;
        const { artifacts } = await (
          await api(`repos/${REPO}/actions/runs/${run.id}/artifacts`)
        ).json();
        for (const artifact of artifacts.filter(
          a => a.name === 'lighthouse-results' && !a.expired
        )) {
          const zip = join(work, `${artifact.id}.zip`);
          const dir = join(work, String(artifact.id));
          const bytes = Buffer.from(
            await (await api(`repos/${REPO}/actions/artifacts/${artifact.id}/zip`)).arrayBuffer()
          );
          writeFileSync(zip, bytes);
          execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
          const reports = readdirSync(dir)
            .filter(file => /^lhr-\d+\.json$/.test(file))
            .map(file => JSON.parse(readFileSync(join(dir, file), 'utf8')));
          const row = rowFromReports(reports, { runId: run.id, sha: run.head_sha, workflow });
          if (row) added.push(row);
        }
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  const runs = mergeRows(existing, added);
  writeFileSync(HISTORY_FILE, `${JSON.stringify({ runs }, null, 2)}\n`);
  console.log(
    `update-lighthouse-history: ${added.length} new rows, ${runs.length} in lighthouse-history.json`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
