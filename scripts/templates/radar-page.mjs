/**
 * The tech radar, /radar/ (#454): what is in use across the public and3rn3t repositories, from
 * data/radar.json (scripts/update-radar.mjs). Everything is in the HTML: no script fills anything
 * in.
 *
 * The drawing is decorative (aria-hidden): each blip's number matches an entry in the lists below
 * it, which carry the same facts as text and are what a screen reader reads.
 */

import { escapeHtml } from '../../modules/utils/html.js';
import { cardDate } from '../og-pages.mjs';
import { AUTHOR, PAGE_SCRIPTS, renderFooter, renderHead, renderNav } from './chrome.mjs';
import { QUADRANTS, RINGS } from '../update-radar.mjs';

const esc = escapeHtml;

export const RADAR_PATH = '/radar/';
const REPO_URL = 'https://github.com/and3rn3t/';

const RING_TEXT = {
  adopt: 'in three or more active repositories',
  trial: 'in one or two active repositories',
  assess: 'only in repositories with no commit for six months',
  hold: 'only in archived repositories, or ones untouched for a year',
};

// ── The drawing ─────────────────────────────────────────────────────────────────────────────────

const SIZE = 640;
const CENTER = SIZE / 2;
/** Each ring's outer radius; the drawing is SIZE wide with the rings in a circle of 300. */
const RING_OUTER = { adopt: 140, trial: 210, assess: 260, hold: 300 };
/** The rows blips sit on in each ring, outermost first. */
const RING_ROWS = { adopt: [118, 88, 58, 30], trial: [188, 160], assess: [235], hold: [280] };
const BLIP_GAP = 26;
/** Blips stay this many degrees clear of the quadrant's edges. */
const EDGE_DEGREES = 6;
/** Quadrant order, clockwise from the top left: the first spans 180° to 270° (y grows down). */
const QUADRANT_START = [180, 270, 0, 90];

const round = n => Math.round(n * 10) / 10;

/**
 * Where each blip of one quadrant and ring sits: rows filled outermost first, each to what fits
 * with BLIP_GAP between blips, the last row taking any overflow; within a row, evenly spread.
 * @returns {{ x: number, y: number }[]}
 */
export function blipPositions(count, quadrantIndex, ring) {
  const rows = RING_ROWS[ring];
  const span = 90 - 2 * EDGE_DEGREES;
  const fits = radius => Math.max(1, Math.floor((radius * span * Math.PI) / 180 / BLIP_GAP));
  const perRow = [];
  let left = count;
  rows.forEach((radius, index) => {
    const take = index === rows.length - 1 ? left : Math.min(left, fits(radius));
    perRow.push(take);
    left -= take;
  });
  const start = QUADRANT_START[quadrantIndex] + EDGE_DEGREES;
  return perRow.flatMap((take, row) =>
    Array.from({ length: take }, (_, i) => {
      const angle = ((start + ((i + 0.5) / take) * span) * Math.PI) / 180;
      return {
        x: round(CENTER + rows[row] * Math.cos(angle)),
        y: round(CENTER + rows[row] * Math.sin(angle)),
      };
    })
  );
}

/** Numbered blips in reading order: by quadrant, then ring, as data/radar.json lists them. */
export function numberBlips(blips) {
  return QUADRANTS.flatMap(quadrant =>
    RINGS.flatMap(ring => blips.filter(blip => blip.quadrant === quadrant && blip.ring === ring))
  ).map((blip, index) => ({ ...blip, number: index + 1 }));
}

function renderDrawing(numbered) {
  const rings = [...RINGS]
    .reverse()
    .map(
      ring =>
        `<circle class="radar-ring" data-ring="${ring}" cx="${CENTER}" cy="${CENTER}" r="${RING_OUTER[ring]}" />`
    )
    .join('\n          ');
  const ringLabels = RINGS.map(
    ring =>
      `<text class="radar-ring-label" x="${CENTER}" y="${CENTER - RING_OUTER[ring] + 14}" text-anchor="middle">${ring}</text>`
  ).join('\n          ');
  const axes = `<line class="radar-axis" x1="${CENTER - 300}" y1="${CENTER}" x2="${CENTER + 300}" y2="${CENTER}" />
          <line class="radar-axis" x1="${CENTER}" y1="${CENTER - 300}" x2="${CENTER}" y2="${CENTER + 300}" />`;
  const corners = [
    [16, 28, 'start'],
    [SIZE - 16, 28, 'end'],
    [SIZE - 16, SIZE - 16, 'end'],
    [16, SIZE - 16, 'start'],
  ];
  const quadrantLabels = QUADRANTS.map(
    (quadrant, i) =>
      `<text class="radar-quadrant-label" x="${corners[i][0]}" y="${corners[i][1]}" text-anchor="${corners[i][2]}">${esc(quadrant)}</text>`
  ).join('\n          ');
  const blips = QUADRANTS.flatMap((quadrant, q) =>
    RINGS.flatMap(ring => {
      const here = numbered.filter(blip => blip.quadrant === quadrant && blip.ring === ring);
      const positions = blipPositions(here.length, q, ring);
      return here.map(
        (blip, i) => `<g class="radar-blip" data-ring="${ring}">
            <circle cx="${positions[i].x}" cy="${positions[i].y}" r="11" />
            <text x="${positions[i].x}" y="${positions[i].y}" text-anchor="middle" dominant-baseline="central">${blip.number}</text>
          </g>`
      );
    })
  ).join('\n          ');
  return `<svg class="radar-drawing" viewBox="0 0 ${SIZE} ${SIZE}" aria-hidden="true" focusable="false">
          ${rings}
          ${axes}
          ${ringLabels}
          ${quadrantLabels}
          ${blips}
        </svg>`;
}

// ── The lists ───────────────────────────────────────────────────────────────────────────────────

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function renderEntry(blip) {
  const use =
    blip.activeRepos === blip.repos.length
      ? plural(blip.repos.length, 'repository', 'repositories')
      : `${blip.activeRepos} active of ${plural(blip.repos.length, 'repository', 'repositories')}`;
  // Each comma stays with its link, so a line never starts with one
  const repos = blip.repos
    .map(
      (repo, i, all) =>
        `<span class="radar-repo"><a class="link" href="${REPO_URL}${encodeURIComponent(repo)}">${esc(repo)}</a>${i < all.length - 1 ? ',' : ''}</span>`
    )
    .join(' ');
  return `<li class="radar-entry" value="${blip.number}">
                <span class="radar-entry__name">${esc(blip.name)}</span>
                <details class="radar-entry__repos">
                  <summary>${use}${blip.pinned ? ', placed by hand' : ''}</summary>
                  <p>${repos}</p>
                </details>
              </li>`;
}

function renderQuadrant(quadrant, numbered, index) {
  const rings = RINGS.map(ring => [
    ring,
    numbered.filter(b => b.quadrant === quadrant && b.ring === ring),
  ])
    .filter(([, blips]) => blips.length)
    .map(
      ([ring, blips]) => `
            <h3 class="radar-ring-title" data-ring="${ring}">${ring[0].toUpperCase()}${ring.slice(1)}</h3>
            <ol class="radar-list" data-ring="${ring}">
              ${blips.map(renderEntry).join('\n              ')}
            </ol>`
    )
    .join('');
  return `
        <section class="radar-quadrant" aria-labelledby="quadrant-${index}">
          <h2 class="radar-quadrant__title" id="quadrant-${index}">${esc(quadrant)}</h2>${rings || '\n          <p class="radar-empty">Nothing here yet.</p>'}
        </section>`;
}

/**
 * @param {{ asOf: string, repositories: number, blips: { name: string, quadrant: string, ring: string, pinned: boolean, repos: string[], activeRepos: number }[] }} radar
 * @returns {string} a complete HTML document
 */
export function renderRadarPage(radar) {
  const numbered = numberBlips(radar.blips);
  return `<!doctype html>
<html lang="en">
  ${renderHead({
    title: `Tech radar | ${AUTHOR}`,
    description:
      'What I build with, read from the dependency files of every public repository: what I use now, what I am trying, and what I have put down.',
    path: RADAR_PATH,
    stylesheets: ['/styles/radar.css'],
  })}
  <body>
    <a href="#main" class="skip-link">Skip to main content</a>
    ${renderNav({ backHref: '/', backLabel: 'Home' })}
    <main id="main" class="article radar">
      <div class="wrap">
        <header class="radar-head">
          <p class="eyebrow">Tech radar</p>
          <h1 class="radar-title">What I build with</h1>
          <p class="radar-lede">
            Read from the dependency files of my ${radar.repositories} public repositories, not
            written by hand, and updated every day. An entry's ring says where it is used:
          </p>
          <dl class="radar-legend">
            ${RINGS.map(ring => `<div><dt data-ring="${ring}">${ring[0].toUpperCase()}${ring.slice(1)}</dt><dd>${RING_TEXT[ring]}</dd></div>`).join('\n            ')}
          </dl>
          <p class="radar-asof">
            Active means not archived, with a commit in the last six months. As of
            <time datetime="${esc(radar.asOf)}">${esc(cardDate(radar.asOf))}</time>.
          </p>
        </header>
        <figure class="radar-figure">
        ${renderDrawing(numbered)}
          <figcaption class="radar-caption">Each number is an entry in the lists below.</figcaption>
        </figure>
        <div class="radar-quadrants">${QUADRANTS.map((quadrant, i) => renderQuadrant(quadrant, numbered, i)).join('\n')}
        </div>
      </div>
    </main>
    ${renderFooter()}
    ${PAGE_SCRIPTS}
  </body>
</html>
`;
}
