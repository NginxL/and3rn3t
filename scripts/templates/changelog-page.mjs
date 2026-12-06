/**
 * The changelog, /changelog/ (#451), and its Atom feed, /changelog/feed.xml: what changed on the
 * site, newest first, one line per merged pull request, from data/changelog.json
 * (scripts/update-changelog.mjs). No script fills anything in.
 */

import { escapeHtml } from '../../modules/utils/html.js';
import { cardDate } from '../og-pages.mjs';
import { AUTHOR, PAGE_SCRIPTS, SITE, renderFooter, renderHead, renderNav } from './chrome.mjs';

const esc = escapeHtml;

export const CHANGELOG_PATH = '/changelog/';
export const CHANGELOG_FEED = '/changelog/feed.xml';
const FEED_ENTRIES = 50;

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

/** "2026-12" as "December 2026". */
const monthName = key => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/**
 * The entries in months, newest first, keeping the order within each month.
 * @param {{ date: string }[]} entries - newest first
 * @returns {[string, typeof entries][]}
 */
export function byMonth(entries) {
  const months = new Map();
  for (const entry of entries) {
    const key = entry.date.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), entry]);
  }
  return [...months];
}

function renderEntry(entry) {
  return `<li class="log-entry">
              <span class="log-entry__section" data-section="${esc(entry.section.toLowerCase())}">${esc(entry.section)}</span>
              <a class="link log-entry__text" href="${esc(entry.url)}">${esc(entry.text)}</a>
              <time class="log-entry__date" datetime="${esc(entry.date)}">${esc(cardDate(entry.date))}</time>
            </li>`;
}

/**
 * @param {{ number: number, date: string, section: string, text: string, url: string }[]} entries - newest first
 * @returns {string} a complete HTML document
 */
export function renderChangelogPage(entries) {
  const months = byMonth(entries);
  return `<!doctype html>
<html lang="en">
  ${renderHead({
    title: `Changelog | ${AUTHOR}`,
    description:
      'What changed on andernet.dev, newest first: one line for each merged pull request that added, fixed or sped up something.',
    path: CHANGELOG_PATH,
    stylesheets: ['/styles/changelog.css'],
    extraMeta: `    <link rel="alternate" type="application/atom+xml" title="andernet.dev changelog" href="${CHANGELOG_FEED}" />`,
  })}
  <body>
    <a href="#main" class="skip-link">Skip to main content</a>
    ${renderNav({ backHref: '/', backLabel: 'Home' })}
    <main id="main" class="article changelog">
      <div class="wrap">
        <header class="log-head">
          <p class="eyebrow">Changelog</p>
          <h1 class="log-title">What changed on this site</h1>
          <p class="log-lede">
            One line for each merged pull request that added, fixed or sped up something, newest
            first, each linked to its pull request. Housekeeping (dependencies, tests, docs) is
            left out. Follow it in a feed reader with the
            <a class="link" href="${CHANGELOG_FEED}">Atom feed</a>.
          </p>
        </header>
${months
  .map(
    ([key, items]) => `
        <section class="log-month" aria-labelledby="month-${key}">
          <h2 class="log-month__title" id="month-${key}">${monthName(key)}</h2>
          <ul class="log-list">
            ${items.map(renderEntry).join('\n            ')}
          </ul>
        </section>`
  )
  .join('\n')}
      </div>
    </main>
    ${renderFooter()}
    ${PAGE_SCRIPTS}
  </body>
</html>
`;
}

const xml = value =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * @param {{ number: number, date: string, section: string, text: string, url: string }[]} entries - newest first
 * @returns {string} an Atom feed of the newest entries
 */
export function renderChangelogFeed(entries) {
  const recent = entries.slice(0, FEED_ENTRIES);
  const updated = recent[0] ? `${recent[0].date}T00:00:00Z` : '1970-01-01T00:00:00Z';
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>andernet.dev changelog</title>
  <subtitle>What changed on andernet.dev, one line per merged pull request.</subtitle>
  <link href="${SITE}${CHANGELOG_FEED}" rel="self" type="application/atom+xml"/>
  <link href="${SITE}${CHANGELOG_PATH}" rel="alternate" type="text/html"/>
  <id>${SITE}${CHANGELOG_PATH}</id>
  <updated>${updated}</updated>
  <author><name>${AUTHOR}</name><uri>${SITE}</uri></author>
${recent
  .map(
    entry => `  <entry>
    <title>${xml(`${entry.section}: ${entry.text}`)}</title>
    <link href="${xml(entry.url)}"/>
    <id>${xml(entry.url)}</id>
    <updated>${entry.date}T00:00:00Z</updated>
    <category term="${xml(entry.section.toLowerCase())}"/>
  </entry>`
  )
  .join('\n')}
</feed>
`;
}
