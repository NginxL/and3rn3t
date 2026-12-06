/**
 * Which year-in-review pages exist (#448): one per data/years/<yyyy>.json. Its own module so the
 * shared footer (chrome.mjs) can link the newest one without importing the page template.
 */

import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The years that have a data file, newest first.
 * @param {string} [root] - the repository
 * @returns {number[]}
 */
export function reviewYears(root = ROOT) {
  try {
    return readdirSync(join(root, 'data', 'years'))
      .map(file => /^(\d{4})\.json$/.exec(file)?.[1])
      .filter(Boolean)
      .map(Number)
      .sort((a, b) => b - a);
  } catch {
    return [];
  }
}

/** @param {number} year */
export const yearPath = year => `/year/${year}/`;
/** @param {number} year */
export const yearCardPath = year => `/og/years/${year}.png`;
