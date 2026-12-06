/**
 * The weekly "week in review" issue (#452): one place for the state of the site, so it doesn't
 * take five dashboards. Plain data, no model: the live numbers from /api/stats and /api/edge, and
 * from GitHub the week's deploys, red runs on main, re-run PR checks (a flake signal), the
 * scheduled checks, open Renovate PRs and the plans' progress.
 *
 * weekly-digest.yml runs it every Monday and opens the issue. Each source that fails is "no data",
 * never a failed run: a digest with a gap is more use than no digest.
 *
 * Usage: GITHUB_TOKEN=... node scripts/weekly-digest.mjs [--days 7]
 */

import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = 'and3rn3t/and3rn3t';
const SITE = 'https://andernet.dev';
const SCHEDULED = ['site-check.yml', 'lighthouse.yml', 'mcp-eval.yml', 'update-github-data.yml'];
const PLANS = [458, 428];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-06" as "6 Dec 2026". */
export const shortDate = iso => {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
};

/** The issue title for a week ending on `end` (a Date). */
export function digestTitle(start, end) {
  return `Week in review: ${shortDate(start.toISOString())} – ${shortDate(end.toISOString())}`;
}

/**
 * Uptime over the days on or after `since`, from /api/stats `uptime.days`.
 * @param {{ day: string, probes: number, ok: number }[]} days
 * @param {string} since - "2026-11-30"
 * @returns {{ percent: number, probes: number, failed: number } | null}
 */
export function uptimeSince(days, since) {
  const recent = (days ?? []).filter(day => day.day >= since);
  const probes = recent.reduce((sum, day) => sum + day.probes, 0);
  if (!probes) return null;
  const ok = recent.reduce((sum, day) => sum + day.ok, 0);
  return { percent: Math.floor((10000 * ok) / probes) / 100, probes, failed: probes - ok };
}

/**
 * Ticked and total checkboxes in an issue body.
 * @param {string} body
 */
export function progress(body) {
  const ticked = (body.match(/^\s*- \[x\]/gim) ?? []).length;
  const open = (body.match(/^\s*- \[ \]/gm) ?? []).length;
  return { ticked, total: ticked + open };
}

const NO_DATA = '_No data this week._';
const link = (text, url) => `[${text}](${url})`;
const ago = (iso, now) => Math.floor((now - Date.parse(iso)) / 86_400_000);

/**
 * The issue body.
 * @param {object} data - what gatherDigest collected; any part may be null
 * @param {{ now: Date, since: Date }} window
 * @returns {string}
 */
export function renderDigest(data, { now, since }) {
  const sinceDay = since.toISOString().slice(0, 10);
  const out = [
    `The state of andernet.dev from ${shortDate(since.toISOString())} to ${shortDate(now.toISOString())}, collected by \`weekly-digest.yml\`. Last week's digest is closed when this one opens.`,
  ];

  // The site
  const site = [];
  if (data.edge?.version) site.push(`- Live Worker: \`${data.edge.version}\``);
  const stats = data.stats;
  if (stats) {
    const uptime = uptimeSince(stats.uptime?.days, sinceDay);
    if (uptime) {
      site.push(
        `- Uptime: **${uptime.percent}%** (${uptime.probes} probes, ${uptime.failed} failed)`
      );
    }
    const api = stats.api?.last7d;
    if (api) {
      site.push(`- API: p50 ${api.p50Ms} ms, p95 ${api.p95Ms} ms, error rate ${api.errorRate}%`);
    }
    if (Array.isArray(stats.mcp)) {
      const calls = stats.mcp.reduce((sum, tool) => sum + tool.calls, 0);
      const errors = stats.mcp.reduce((sum, tool) => sum + tool.errors, 0);
      const top = [...stats.mcp].sort((a, b) => b.calls - a.calls).slice(0, 3);
      site.push(
        `- MCP: ${calls} tool calls, ${errors} error${errors === 1 ? '' : 's'}${top.length ? ` (most: ${top.map(t => `\`${t.tool}\` ${t.calls}`).join(', ')})` : ''}`
      );
    }
    if (stats.csp) {
      const top = (stats.csp.byDirective ?? []).slice(0, 3);
      site.push(
        `- CSP reports: **${stats.csp.last7d}**${top.length ? ` (${top.map(d => `\`${d.directive}\` ${d.count}`).join(', ')})` : ''}`
      );
    }
    if (stats.clientErrors) {
      const top = (stats.clientErrors.top ?? []).slice(0, 3);
      site.push(
        `- Client errors: **${stats.clientErrors.last7d}**${top.length ? ` (${top.map(e => `${e.name} in \`${e.file}\` ×${e.count}`).join(', ')})` : ''}`
      );
    }
    if (stats.browserCheck?.at) {
      const failing = (stats.browserCheck.pages ?? []).filter(page => !page.ok);
      site.push(
        `- Browser check (${stats.browserCheck.at.slice(0, 10)}): ${failing.length ? `**${failing.length} page(s) failing**` : 'every page passed'}`
      );
    }
  }
  out.push(
    `## The site\n\n${site.length ? site.join('\n') : NO_DATA}\n\nDetail: ${link('/status/', `${SITE}/status/`)}`
  );

  // Deploys
  if (data.deploys) {
    const ok = data.deploys.filter(run => run.conclusion === 'success');
    const failed = data.deploys.filter(run => run.conclusion === 'failure');
    const lines = data.deploys
      .slice(0, 10)
      .map(
        run =>
          `- ${run.conclusion === 'success' ? '✅' : run.conclusion === 'failure' ? '❌' : '⏳'} ${link(run.head_sha.slice(0, 7), run.html_url)} ${run.display_title}`
      );
    out.push(
      `## Deploys\n\n${data.deploys.length ? `${ok.length} deployed, ${failed.length} failed.\n\n${lines.join('\n')}` : 'No deploys this week.'}`
    );
  } else {
    out.push(`## Deploys\n\n${NO_DATA}`);
  }

  // CI
  const ci = [];
  if (data.redOnMain) {
    const byWorkflow = new Map();
    for (const run of data.redOnMain) {
      byWorkflow.set(run.name, [...(byWorkflow.get(run.name) ?? []), run]);
    }
    ci.push(
      byWorkflow.size
        ? `Red on main:\n${[...byWorkflow].map(([name, runs]) => `- ${link(name, runs[0].html_url)}: ${runs.length} run(s)`).join('\n')}`
        : 'Nothing red on main.'
    );
  }
  if (data.reruns) {
    ci.push(
      data.reruns.length
        ? `PR checks that needed a re-run (flake watch, #441):\n${data.reruns
            .slice(0, 10)
            .map(
              run =>
                `- ${link(`${run.name} #${run.run_number}`, run.html_url)} (attempt ${run.run_attempt}) on ${run.display_title}`
            )
            .join('\n')}`
        : 'No PR check needed a re-run.'
    );
  }
  if (data.scheduled) {
    ci.push(
      `Scheduled checks, latest run:\n${data.scheduled
        .map(({ workflow, run }) =>
          run
            ? `- ${run.conclusion === 'success' ? '✅' : '❌'} ${link(run.name, run.html_url)} (${run.created_at.slice(0, 10)})`
            : `- ${workflow}: no run`
        )
        .join('\n')}`
    );
  }
  out.push(`## CI\n\n${ci.length ? ci.join('\n\n') : NO_DATA}`);

  // Dependencies
  if (data.renovate) {
    const lines = data.renovate
      .slice(0, 10)
      .map(
        pr =>
          `- ${link(`#${pr.number}`, pr.html_url)} ${pr.title} (${ago(pr.created_at, now)} days)`
      );
    out.push(
      `## Dependencies\n\n${data.renovate.length ? `${data.renovate.length} open Renovate PR(s):\n\n${lines.join('\n')}` : 'No open Renovate PRs.'}`
    );
  } else {
    out.push(`## Dependencies\n\n${NO_DATA}`);
  }

  // Plans
  if (data.plans?.length) {
    out.push(
      `## Plans\n\n${data.plans
        .map(plan => `- #${plan.number} ${plan.title}: ${plan.ticked} of ${plan.total} done`)
        .join('\n')}`
    );
  }
  return `${out.join('\n\n')}\n`;
}

/** Each source on its own: a failure is null (rendered as "no data"), never a thrown error. */
async function attempt(label, task) {
  try {
    return await task();
  } catch (error) {
    console.error(`weekly-digest: ${label} unavailable: ${error.message}`);
    return null;
  }
}

async function gatherDigest({ token, since }) {
  const gh = async path => {
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'andernet-weekly-digest',
      },
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  };
  const json = async url => {
    const response = await fetch(url, { headers: { 'User-Agent': 'andernet-weekly-digest' } });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  };
  const created = `created=>=${since.toISOString().slice(0, 10)}`;
  const runs = path => gh(path).then(body => body.workflow_runs);

  const [edge, stats, deploys, redOnMain, prRuns, scheduled, pulls, plans] = await Promise.all([
    attempt('edge', () => json(`${SITE}/api/edge`)),
    attempt('stats', () => json(`${SITE}/api/stats`)),
    attempt('deploys', () =>
      runs(
        `repos/${REPO}/actions/workflows/deploy-site.yml/runs?branch=main&${created}&per_page=50`
      )
    ),
    attempt('red runs', () =>
      runs(`repos/${REPO}/actions/runs?branch=main&status=failure&${created}&per_page=100`)
    ),
    attempt('PR runs', () =>
      runs(`repos/${REPO}/actions/runs?event=pull_request&${created}&per_page=100`)
    ),
    attempt('scheduled', () =>
      Promise.all(
        SCHEDULED.map(async workflow => ({
          workflow,
          run:
            (
              await runs(
                `repos/${REPO}/actions/workflows/${workflow}/runs?status=completed&per_page=1`
              )
            )[0] ?? null,
        }))
      )
    ),
    attempt('pull requests', () => gh(`repos/${REPO}/pulls?state=open&per_page=100`)),
    attempt('plans', () =>
      Promise.all(
        PLANS.map(async number => {
          const issue = await gh(`repos/${REPO}/issues/${number}`);
          return { number, title: issue.title, ...progress(issue.body ?? '') };
        })
      )
    ),
  ]);

  return {
    edge,
    stats,
    deploys,
    redOnMain,
    reruns: prRuns?.filter(run => run.run_attempt > 1) ?? null,
    scheduled,
    renovate: pulls
      ? pulls
          .filter(pr => /renovate/i.test(pr.user?.login ?? ''))
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
      : null,
    plans,
  };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const args = process.argv.slice(2);
  const days = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) : 7;
  const now = new Date();
  const since = new Date(now.getTime() - days * 86_400_000);
  const data = await gatherDigest({ token, since });
  // The workflow names the issue from this; run by hand, the title is printed first
  const title = digestTitle(since, now);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `title=${title}\n`);
  else console.error(title);
  process.stdout.write(renderDigest(data, { now, since }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
