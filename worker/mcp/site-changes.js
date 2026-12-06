/**
 * What the site is made of, and what changed on it: the tech radar (#454, data/radar.json) and
 * the changelog (#451, data/changelog.json), both collected by the daily data workflow.
 *
 * Workers-compatible: no Node built-ins.
 */

import { z } from 'zod';
import { SITE_ORIGIN, loadChangelog, loadRadar } from '../site-data.js';
import { OUTPUT, asData } from './shared.js';

export const CHANGE_SECTIONS = ['Added', 'Fixed', 'Faster', 'Changed'];
export const QUADRANTS = ['Web libraries', 'Web tooling', 'Python', 'Rust and Swift'];
export const RINGS = ['adopt', 'trial', 'assess', 'hold'];

/** @param {{ env: object, registerTool: Function }} context */
export function registerSiteChanges({ env, registerTool }) {
    registerTool(
        'recent_changes',
        {
            title: 'Recent changes to the site',
            description:
                'What changed on andernet.dev, newest first: one line per merged pull request that added, fixed, sped up or changed something, each linked to its pull request. Housekeeping is left out.',
            outputSchema: OUTPUT.changes,
            inputSchema: {
                limit: z
                    .number()
                    .int()
                    .min(1)
                    .max(50)
                    .optional()
                    .describe('How many changes, 1 to 50 (default 10)'),
                section: z.enum(CHANGE_SECTIONS).optional().describe('Only one kind of change'),
            },
        },
        async ({ limit = 10, section }) => {
            const entries = await loadChangelog(env);
            const matching = section ? entries.filter(entry => entry.section === section) : entries;
            return asData({
                changes: matching.slice(0, limit).map(entry => ({
                    date: entry.date,
                    section: entry.section,
                    text: entry.text,
                    pull_request: entry.number,
                    url: entry.url,
                })),
                total: matching.length,
                changelog: `${SITE_ORIGIN}/changelog/`,
            });
        }
    );

    registerTool(
        'get_stack',
        {
            title: 'What Matthew builds with',
            description:
                "The tech radar: the libraries and tools in use across Matthew's public repositories, read from their dependency files. Each entry has a ring (adopt: in 3+ active repos; trial: 1-2; assess: none active but touched this year; hold: only archived or untouched repos) and the repositories that use it.",
            outputSchema: OUTPUT.stack,
            inputSchema: {
                quadrant: z.enum(QUADRANTS).optional().describe('Only one area'),
                ring: z.enum(RINGS).optional().describe('Only one ring'),
            },
        },
        async ({ quadrant, ring }) => {
            const radar = await loadRadar(env);
            const entries = radar.blips.filter(
                blip => (!quadrant || blip.quadrant === quadrant) && (!ring || blip.ring === ring)
            );
            return asData({
                as_of: radar.asOf,
                repositories: radar.repositories,
                entries: entries.map(blip => ({
                    name: blip.name,
                    quadrant: blip.quadrant,
                    ring: blip.ring,
                    active_repos: blip.activeRepos,
                    repos: blip.repos,
                    placed_by_hand: blip.pinned,
                })),
                radar: `${SITE_ORIGIN}/radar/`,
            });
        }
    );
}
