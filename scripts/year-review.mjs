/**
 * Collect one year of numbers for the year-in-review page (/year/<yyyy>/, #448) into
 * data/years/<yyyy>.json. scripts/generate-site.mjs renders the page from that file, so the page
 * only changes when this script is run again.
 *
 * Sources: GitHub's contributions for the year (GraphQL `contributionsCollection`, public
 * repositories only: a private repository's name never reaches the file), the merged pull
 * requests on this site's own repository, and the posts in posts-data.json dated in that year.
 *
 * A year that has ended is final: once a file says `final: true`, running again leaves it alone
 * unless `--force` is given, so the published page does not drift as GitHub recounts.
 *
 * Usage: GITHUB_TOKEN=... node scripts/year-review.mjs [--year 2026] [--force]
 * year-review.yml runs it on 1 January for the year that just ended, and on demand.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN = 'and3rn3t';
const SITE_REPO = 'and3rn3t/and3rn3t';

export const yearFile = year => join(ROOT, 'data', 'years', `${year}.json`);

const QUERY = `query ($login: String!, $from: DateTime!, $to: DateTime!, $siteQuery: String!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
      commitContributionsByRepository(maxRepositories: 25) {
        repository { name isPrivate isFork url primaryLanguage { name } }
        contributions { totalCount }
      }
      repositoryContributions(first: 100) {
        nodes { repository { name isPrivate isFork url description createdAt primaryLanguage { name } } }
      }
    }
  }
  site: search(query: $siteQuery, type: ISSUE, first: 1) { issueCount }
}`;

// What reaches the file from the API is checked and rebuilt here, never copied through: a
// repository name must look like one, its address is built from the name, counts are whole
// numbers and text is cut to length.
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const count = value => (Number.isInteger(value) && value >= 0 ? value : 0);
const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const isoDay = value =>
  /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? String(value).slice(0, 10) : '';
const repoUrl = name => `https://github.com/${LOGIN}/${name}`;

/**
 * Busiest day and week, longest run of active days, and a total per month.
 * @param {{ date: string, count: number }[]} days - every day of the year, in order
 */
export function summarizeCalendar(days) {
  const months = Array.from({ length: 12 }, () => 0);
  let busiestDay = null;
  let longestStreak = 0;
  let streak = 0;
  let activeDays = 0;
  for (const day of days) {
    months[Number(day.date.slice(5, 7)) - 1] += day.count;
    if (day.count > 0) {
      activeDays += 1;
      streak += 1;
      longestStreak = Math.max(longestStreak, streak);
    } else {
      streak = 0;
    }
    if (day.count > 0 && (!busiestDay || day.count > busiestDay.count)) busiestDay = day;
  }
  // Weeks of seven days from the first day of the year, so a week never spans two years
  let busiestWeek = null;
  for (let start = 0; start < days.length; start += 7) {
    const week = days.slice(start, start + 7);
    const count = week.reduce((sum, day) => sum + day.count, 0);
    if (count > 0 && (!busiestWeek || count > busiestWeek.count)) {
      busiestWeek = { start: week[0].date, count };
    }
  }
  return { activeDays, longestStreak, busiestDay, busiestWeek, months };
}

/**
 * Commits per language, from the primary language of each repository committed to.
 * @param {{ language: string | null, commits: number }[]} repos
 */
export function topLanguages(repos, limit = 5) {
  const totals = new Map();
  for (const repo of repos) {
    if (!repo.language) continue;
    totals.set(repo.language, (totals.get(repo.language) ?? 0) + repo.commits);
  }
  const all = [...totals.values()].reduce((sum, n) => sum + n, 0);
  return [...totals]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, commits]) => ({
      name,
      commits,
      share: all ? Math.round((100 * commits) / all) : 0,
    }));
}

/**
 * The year file, from the GraphQL answer and the posts.
 * @param {{ year: number, data: object, posts: { slug: string, title: string, date: string }[], now: Date }} input
 */
export function buildYear({ year, data, posts, now }) {
  const collection = data.user.contributionsCollection;
  const days = collection.contributionCalendar.weeks
    .flatMap(week => week.contributionDays)
    .map(day => ({ date: isoDay(day.date), count: count(day.contributionCount) }))
    .filter(day => day.date.startsWith(`${year}-`));

  const repos = collection.commitContributionsByRepository
    .filter(entry => !entry.repository.isPrivate && REPO_NAME.test(entry.repository.name))
    .map(entry => ({
      name: entry.repository.name,
      url: repoUrl(entry.repository.name),
      language: text(entry.repository.primaryLanguage?.name, 40) || null,
      commits: count(entry.contributions.totalCount),
    }))
    .sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));

  const started = collection.repositoryContributions.nodes
    .map(node => node.repository)
    .filter(repo => !repo.isPrivate && !repo.isFork && REPO_NAME.test(repo.name))
    .map(repo => ({
      name: repo.name,
      url: repoUrl(repo.name),
      description: text(repo.description, 300),
      language: text(repo.primaryLanguage?.name, 40) || null,
      created: isoDay(repo.createdAt),
    }))
    .sort((a, b) => a.created.localeCompare(b.created));

  const final = now.getTime() >= Date.UTC(year + 1, 0, 1);
  return {
    year,
    final,
    // The last day the numbers cover: the year's end once it is over, else the day of the run
    asOf: final ? `${year}-12-31` : now.toISOString().slice(0, 10),
    totals: {
      contributions: count(collection.contributionCalendar.totalContributions),
      commits: count(collection.totalCommitContributions),
      pullRequests: count(collection.totalPullRequestContributions),
      reviews: count(collection.totalPullRequestReviewContributions),
      issues: count(collection.totalIssueContributions),
      repositories: repos.length,
    },
    calendar: { ...summarizeCalendar(days), days },
    topRepositories: repos.slice(0, 8),
    languages: topLanguages(repos),
    started,
    posts: posts
      .filter(post => post.date.startsWith(`${year}-`))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(({ slug, title, date }) => ({ slug, title, date })),
    site: { pullRequestsMerged: count(data.site.issueCount) },
  };
}

/** Whether the year's file exists and says it is final (no separate exists check: no race). */
function readFinal(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).final === true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function fetchYear(year, token) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'andernet-year-review',
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        login: LOGIN,
        from: `${year}-01-01T00:00:00Z`,
        to: `${year}-12-31T23:59:59Z`,
        siteQuery: `repo:${SITE_REPO} is:pr is:merged merged:${year}-01-01..${year}-12-31`,
      },
    }),
  });
  const body = await response.json();
  if (!response.ok || body.errors) {
    throw new Error(
      `GitHub GraphQL failed (${response.status}): ${JSON.stringify(body.errors ?? body)}`
    );
  }
  return body.data;
}

async function main() {
  const args = process.argv.slice(2);
  const yearArg = args[args.indexOf('--year') + 1];
  const now = new Date();
  // Run in January without --year, it means the year that just ended
  const year = args.includes('--year')
    ? Number(yearArg)
    : now.getUTCFullYear() - (now.getUTCMonth() === 0 ? 1 : 0);
  if (!Number.isInteger(year) || year < 2008 || year > now.getUTCFullYear()) {
    throw new Error(`Not a year this can collect: ${yearArg}`);
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');

  const file = yearFile(year);
  if (readFinal(file) && !args.includes('--force')) {
    console.log(`year-review: ${year} is final already; pass --force to collect it again`);
    return;
  }

  const { posts } = JSON.parse(readFileSync(join(ROOT, 'posts-data.json'), 'utf8'));
  const review = buildYear({ year, data: await fetchYear(year, token), posts, now });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(review, null, 2)}\n`);
  console.log(
    `year-review: wrote data/years/${year}.json (${review.totals.contributions} contributions, ` +
      `${review.final ? 'final' : `as of ${review.asOf}`})`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
