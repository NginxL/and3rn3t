/**
 * Project health (#449): fills each `[data-health]` line on the project cards and project pages
 * from /repo-health.json, which the daily data workflow writes: CI on the latest commit, the latest
 * release and the last push. The pages carry only the empty line (live numbers stay out of the
 * HTML), so a repo with no entry, or a failed load, leaves the line empty and nothing else.
 *
 * DOM calls only: no string from the data reaches a markup sink.
 */

import { loadJSON } from './utils/data.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "today", "yesterday", "3 days ago", "2 weeks ago", "5 months ago", "over a year ago".
 * @param {string} isoDate - "2026-12-04"
 * @param {number} now - ms since the epoch
 * @returns {string}
 */
export function sinceLabel(isoDate, now) {
    const then = Date.parse(`${isoDate}T00:00:00Z`);
    if (!Number.isFinite(then)) return '';
    const today = Math.floor(now / DAY_MS);
    const days = Math.max(0, today - Math.floor(then / DAY_MS));
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
    if (days < 365) return `${Math.floor(days / 30)} months ago`;
    return 'over a year ago';
}

/**
 * What one line says, as plain parts (pure, so tests read it without a DOM).
 * @param {{ ci?: 'passing' | 'failing' | null, failing?: string[], pushed?: string,
 *   release?: { tag: string, date: string, url: string } | null }} health
 * @param {number} now
 * @returns {{ ci: null | { state: string, text: string, title: string },
 *   release: null | { text: string, href: string, title: string }, pushed: string }}
 */
export function describeHealth(health, now) {
    const ci =
        health.ci === 'passing' || health.ci === 'failing'
            ? {
                  state: health.ci,
                  text: health.ci === 'passing' ? 'CI passing' : 'CI failing',
                  title:
                      health.ci === 'passing'
                          ? 'Every check passed on the latest commit'
                          : `Failing on the latest commit: ${(health.failing ?? []).join(', ')}`,
              }
            : null;
    const release =
        health.release?.tag && /^https:\/\/github\.com\//.test(health.release.url ?? '')
            ? {
                  text: health.release.tag,
                  href: health.release.url,
                  title: `Latest release, ${sinceLabel(health.release.date, now)}`,
              }
            : null;
    const pushed = health.pushed ? `updated ${sinceLabel(health.pushed, now)}` : '';
    return { ci, release, pushed };
}

/**
 * @param {HTMLElement} slot
 * @param {ReturnType<typeof describeHealth>} line
 */
function fill(slot, line) {
    const parts = [];
    if (line.ci) {
        const ci = document.createElement('span');
        ci.className = 'project-health__ci';
        ci.dataset.ci = line.ci.state;
        ci.title = line.ci.title;
        ci.textContent = line.ci.text;
        parts.push(ci);
    }
    if (line.release) {
        const link = document.createElement('a');
        link.className = 'link';
        link.href = line.release.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = line.release.title;
        link.textContent = line.release.text;
        parts.push(link);
    }
    if (line.pushed) parts.push(line.pushed);
    if (!parts.length) return;
    slot.replaceChildren(...parts.flatMap((part, i) => (i ? [' · ', part] : [part])));
}

/**
 * @param {ParentNode} [root]
 * @param {number} [now]
 * @returns {Promise<number>} how many lines were filled
 */
export async function initProjectHealth(root = document, now = Date.now()) {
    const slots = [...root.querySelectorAll('[data-health]')];
    if (!slots.length) return 0;
    const data = await loadJSON('/repo-health.json');
    if (!data?.repos) return 0;
    const byName = new Map(
        Object.entries(data.repos).map(([name, health]) => [name.toLowerCase(), health])
    );
    let filled = 0;
    for (const slot of slots) {
        const health = byName.get(slot.dataset.health.toLowerCase());
        if (!health) continue;
        fill(slot, describeHealth(health, now));
        filled += 1;
    }
    return filled;
}
