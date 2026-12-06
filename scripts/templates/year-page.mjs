/**
 * The year-in-review page, /year/<yyyy>/ (#448): a year of work in numbers, rendered from
 * data/years/<yyyy>.json (scripts/year-review.mjs collects it). Everything is in the HTML: no
 * script fills anything in, so the page is the same for a crawler, an agent and a visitor.
 *
 * The contribution calendar is drawn with one element per day; its numbers are also in the
 * "By month" list, which is what a screen reader reads.
 */

import { escapeHtml } from '../../modules/utils/html.js';
import { cardDate } from '../og-pages.mjs';
import {
  AUTHOR,
  PAGE_SCRIPTS,
  SITE,
  renderFooter,
  renderHead,
  renderNav,
  renderPagerLink,
} from './chrome.mjs';
import { yearPath } from './years.mjs';

const esc = escapeHtml;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const number = n => n.toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

/**
 * Level 0 to 4 for each day, by quartile of the active days, as GitHub's own calendar does.
 * @param {{ count: number }[]} days
 * @returns {number[]}
 */
export function dayLevels(days) {
  const active = days
    .map(day => day.count)
    .filter(count => count > 0)
    .sort((a, b) => a - b);
  if (!active.length) return days.map(() => 0);
  const at = q => active[Math.min(active.length - 1, Math.floor(q * active.length))];
  const cuts = [at(0.25), at(0.5), at(0.75)];
  return days.map(({ count }) => {
    if (count === 0) return 0;
    return 1 + cuts.filter(cut => count > cut).length;
  });
}

function renderCalendar(review) {
  const { days } = review.calendar;
  if (!days.length) return '';
  const levels = dayLevels(days);
  // The first column starts on the weekday of 1 January (Sunday at the top)
  const offset = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const cells = days
    .map((day, i) => {
      const start = i === 0 && offset ? ` style="grid-row-start: ${offset + 1}"` : '';
      return `<span class="year-cal__day" data-level="${levels[i]}"${start}></span>`;
    })
    .join('');
  return `<div class="year-cal" role="img" aria-label="${esc(
    `A calendar of ${review.year}: ${plural(review.totals.contributions, 'contribution')} on ${plural(review.calendar.activeDays, 'day')}. The totals per month follow.`
  )}">${cells}</div>
          <p class="year-cal__legend" aria-hidden="true">
            Less
            <span class="year-cal__day" data-level="0"></span><span class="year-cal__day" data-level="1"></span><span class="year-cal__day" data-level="2"></span><span class="year-cal__day" data-level="3"></span><span class="year-cal__day" data-level="4"></span>
            More
          </p>`;
}

/**
 * One row of a bar list: a name, a bar as wide as its share of the largest, and the figure.
 * @param {{ name: string, href?: string, value: number, max: number, figure: string, hint?: string }} row
 */
function renderMeter({ name, href, value, max, figure, hint }) {
  const width = max ? Math.round((100 * value) / max) : 0;
  const label = href ? `<a class="link" href="${esc(href)}">${esc(name)}</a>` : esc(name);
  return `<li class="meter">
              <span class="meter__label">
                <span class="meter__name">${label}</span>${hint ? `\n                <span class="meter__hint">${esc(hint)}</span>` : ''}
              </span>
              <span class="meter__track" aria-hidden="true"><span class="meter__fill" style="--w: ${width}%"></span></span>
              <span class="meter__figure"><span class="meter__value">${esc(figure)}</span></span>
            </li>`;
}

const section = (
  id,
  title,
  body,
  note = ''
) => `<section class="status-section" aria-labelledby="${id}">
          <h2 class="status-section__title" id="${id}">${title}</h2>${note ? `\n          <p class="status-note">${note}</p>` : ''}
          ${body}
        </section>`;

const tile = (label, value, sub = '') => `<div class="stat">
            <dt>${esc(label)}</dt>
            <dd class="stat__value">${esc(value)}</dd>${sub ? `\n            <dd class="stat__sub">${esc(sub)}</dd>` : ''}
          </div>`;

/**
 * @param {object} input
 * @param {object} input.review - a data/years/<yyyy>.json file
 * @param {Map<string, string>} input.projectPages - repository name (lowercase) → project page path
 * @param {number[]} input.years - every year with a page, newest first (for the pager)
 * @param {string} [input.image] - an absolute URL for the share card
 * @returns {string} a complete HTML document
 */
export function renderYearPage({ review, projectPages, years, image }) {
  const { year, totals, calendar } = review;
  const repoHref = repo => projectPages.get(repo.name.toLowerCase()) ?? repo.url;
  const title = `${year} in code`;
  const description = `${AUTHOR}’s ${year} on GitHub: ${plural(totals.contributions, 'contribution')}, ${plural(totals.commits, 'commit')} and ${plural(totals.pullRequests, 'pull request')} across ${plural(totals.repositories, 'public repository', 'public repositories')}.`;

  const newer = years.find(y => y === year + 1);
  const older = years.find(y => y === year - 1);

  const monthMax = Math.max(...calendar.months);
  const repoMax = review.topRepositories[0]?.commits ?? 0;
  const langMax = review.languages[0]?.commits ?? 0;

  const highlights = [
    calendar.busiestDay &&
      tile(
        'Busiest day',
        cardDate(calendar.busiestDay.date),
        plural(calendar.busiestDay.count, 'contribution')
      ),
    calendar.busiestWeek &&
      tile(
        'Busiest week',
        `from ${cardDate(calendar.busiestWeek.start)}`,
        plural(calendar.busiestWeek.count, 'contribution')
      ),
    tile('Longest streak', plural(calendar.longestStreak, 'day'), 'in a row with a contribution'),
    tile('Active days', number(calendar.activeDays), `of ${plural(calendar.days.length, 'day')}`),
  ]
    .filter(Boolean)
    .join('\n          ');

  return `<!doctype html>
<html lang="en">
  ${renderHead({
    title: `${title} | ${AUTHOR}`,
    description,
    path: yearPath(year),
    image,
    stylesheets: ['/styles/status.css', '/styles/year.css'],
    structuredData: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
        description,
        url: `${SITE}${yearPath(year)}`,
        author: { '@type': 'Person', name: AUTHOR, url: SITE },
      },
    ],
  })}
  <body>
    <a href="#main" class="skip-link">Skip to main content</a>
    ${renderNav({ backHref: '/', backLabel: 'Home' })}
    <main id="main" class="article status year">
      <div class="wrap">
        <header class="status-head">
          <p class="eyebrow">Year in review</p>
          <h1 class="status-title">${esc(title)}</h1>
          <p class="status-lede">
            A year of building in public, from GitHub’s own contribution data: what I committed to,
            what I started, and what I wrote about it.${
              review.final
                ? ''
                : ` <strong>The year isn’t over:</strong> these numbers run to ${esc(cardDate(review.asOf))}.`
            }
          </p>
        </header>

        <dl class="stat-grid">
          ${tile('Contributions', number(totals.contributions))}
          ${tile('Commits', number(totals.commits))}
          ${tile('Pull requests', number(totals.pullRequests), `${plural(totals.reviews, 'review')} given`)}
          ${tile('Repositories', number(totals.repositories), 'public, committed to')}
        </dl>

        ${section('calendar-title', 'Every day of the year', renderCalendar(review))}

        ${section(
          'months-title',
          'By month',
          `<ol class="meter-list">
            ${calendar.months
              .map((count, i) =>
                renderMeter({ name: MONTHS[i], value: count, max: monthMax, figure: number(count) })
              )
              .join('\n            ')}
          </ol>`
        )}

        ${section('highlights-title', 'Highlights', `<dl class="stat-grid">\n          ${highlights}\n        </dl>`)}

        ${section(
          'repos-title',
          'Most commits',
          `<ol class="meter-list">
            ${review.topRepositories
              .map(repo =>
                renderMeter({
                  name: repo.name,
                  href: repoHref(repo),
                  hint: repo.language ?? undefined,
                  value: repo.commits,
                  max: repoMax,
                  figure: plural(repo.commits, 'commit'),
                })
              )
              .join('\n            ')}
          </ol>`
        )}

        ${section(
          'languages-title',
          'Languages',
          `<ol class="meter-list">
            ${review.languages
              .map(lang =>
                renderMeter({
                  name: lang.name,
                  value: lang.commits,
                  max: langMax,
                  figure: `${lang.share}%`,
                })
              )
              .join('\n            ')}
          </ol>`,
          'Each repository’s main language, weighted by the commits made to it.'
        )}
${
  review.started.length
    ? `
        ${section(
          'started-title',
          `Started in ${year}`,
          `<ul class="year-started">
            ${review.started
              .map(
                repo =>
                  `<li><a class="link" href="${esc(repoHref(repo))}">${esc(repo.name)}</a>${
                    repo.description
                      ? ` <span class="year-started__desc">${esc(repo.description)}</span>`
                      : ''
                  }</li>`
              )
              .join('\n            ')}
          </ul>`,
          `${plural(review.started.length, 'new public repository', 'new public repositories')}, oldest first.`
        )}
`
    : ''
}${
    review.posts.length
      ? `
        ${section(
          'posts-title',
          `Written in ${year}`,
          `<ul class="year-posts">
            ${review.posts
              .map(
                post =>
                  `<li><a class="link" href="/posts/${esc(post.slug)}/">${esc(post.title)}</a> <span class="year-posts__date">${esc(cardDate(post.date))}</span></li>`
              )
              .join('\n            ')}
          </ul>`
        )}
`
      : ''
  }
        ${section(
          'site-title',
          'This site',
          `<p class="status-note">
            ${plural(review.site.pullRequestsMerged, 'pull request')} merged into
            <a class="link" href="https://github.com/and3rn3t/and3rn3t">the site’s own repository</a> in ${year}.
            The <a class="link" href="/status/">status page</a> has how it is running today.
          </p>`
        )}

        <p class="status-note year-source">
          Public repositories only. The numbers come from GitHub’s contribution data, collected by a
          <a class="link" href="https://github.com/and3rn3t/and3rn3t/blob/main/.github/workflows/year-review.yml">scheduled workflow</a>${
            review.final ? ' and frozen once the year ended' : ''
          }.
        </p>
${
  newer || older
    ? `
        <nav class="pager" aria-label="Other years">
          ${renderPagerLink(older ? { href: yearPath(older), title: `${older} in code`, label: 'Previous year' } : null, 'prev')}
          ${renderPagerLink(newer ? { href: yearPath(newer), title: `${newer} in code`, label: 'Next year' } : null, 'next')}
        </nav>
`
    : ''
}      </div>
    </main>
    ${renderFooter()}
    ${PAGE_SCRIPTS}
  </body>
</html>
`;
}
