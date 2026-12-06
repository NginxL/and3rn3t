/**
 * The weekly digest (scripts/weekly-digest.mjs, #452): the sums, and that a missing source is
 * "no data" rather than a broken issue.
 */
import { describe, expect, it } from 'vitest';

import {
    digestTitle,
    progress,
    renderDigest,
    shortDate,
    uptimeSince,
} from '../../scripts/weekly-digest.mjs';

const now = new Date('2026-12-07T09:00:00Z');
const since = new Date('2026-11-30T09:00:00Z');

describe('helpers', () => {
    it('names the week', () => {
        expect(digestTitle(since, now)).toBe('Week in review: 30 Nov 2026 – 7 Dec 2026');
        expect(shortDate('2026-01-05T00:00:00Z')).toBe('5 Jan 2026');
    });

    it('counts uptime from the first day of the week only, rounding down', () => {
        const days = [
            { day: '2026-11-29', probes: 288, ok: 0 },
            { day: '2026-11-30', probes: 288, ok: 288 },
            { day: '2026-12-01', probes: 288, ok: 287 },
        ];
        expect(uptimeSince(days, '2026-11-30')).toEqual({ percent: 99.82, probes: 576, failed: 1 });
        expect(uptimeSince([], '2026-11-30')).toBeNull();
    });

    it('counts ticked and open boxes, nested ones too', () => {
        expect(progress('- [x] a\n- [ ] b\n  - [X] c\n  - [ ] d\ntext - [ ] not a box')).toEqual({
            ticked: 2,
            total: 4,
        });
    });
});

describe('renderDigest', () => {
    it('says "no data" for every source that failed', () => {
        const body = renderDigest({}, { now, since });
        expect(body.match(/No data this week/g)).toHaveLength(4);
        expect(body).not.toContain('## Plans');
    });

    it('renders each section from its data', () => {
        const run = (extra = {}) => ({
            name: 'E2E',
            html_url: 'https://github.com/x/actions/runs/1',
            head_sha: 'abcdef1234',
            display_title: 'feat: x',
            conclusion: 'success',
            run_number: 9,
            run_attempt: 2,
            created_at: '2026-12-06T00:00:00Z',
            ...extra,
        });
        const body = renderDigest(
            {
                edge: { version: '17d17a8' },
                stats: {
                    uptime: { days: [{ day: '2026-12-01', probes: 100, ok: 100 }] },
                    api: { last7d: { p50Ms: 4, p95Ms: 200, errorRate: 0 } },
                    mcp: [
                        { tool: 'list_posts', calls: 10, errors: 0 },
                        { tool: 'get_post', calls: 3, errors: 1 },
                    ],
                    csp: { last7d: 5, byDirective: [{ directive: 'script-src-elem', count: 5 }] },
                    clientErrors: { last7d: 0, top: [] },
                    browserCheck: {
                        at: '2026-12-06T06:30:00Z',
                        pages: [{ ok: true }, { ok: false }],
                    },
                },
                deploys: [run(), run({ conclusion: 'failure', head_sha: '9999999aaa' })],
                redOnMain: [run({ name: 'Site Check' }), run({ name: 'Site Check' })],
                reruns: [run()],
                scheduled: [
                    { workflow: 'lighthouse.yml', run: run({ name: 'Lighthouse CI' }) },
                    { workflow: 'mcp-eval.yml', run: null },
                ],
                renovate: [
                    {
                        number: 5,
                        title: 'chore(deps): x',
                        html_url: 'https://github.com/x/pull/5',
                        created_at: '2026-11-27T09:00:00Z',
                    },
                ],
                plans: [{ number: 458, title: 'Plan', ticked: 3, total: 10 }],
            },
            { now, since }
        );
        expect(body).toContain('- Live Worker: `17d17a8`');
        expect(body).toContain('- Uptime: **100%** (100 probes, 0 failed)');
        expect(body).toContain(
            '- MCP: 13 tool calls, 1 error (most: `list_posts` 10, `get_post` 3)'
        );
        expect(body).toContain('**1 page(s) failing**');
        expect(body).toContain('1 deployed, 1 failed.');
        expect(body).toContain('- [Site Check](https://github.com/x/actions/runs/1): 2 run(s)');
        expect(body).toContain('(attempt 2)');
        expect(body).toContain('- mcp-eval.yml: no run');
        expect(body).toContain('(10 days)');
        expect(body).toContain('- #458 Plan: 3 of 10 done');
        expect(body).not.toContain('No data this week');
    });
});
