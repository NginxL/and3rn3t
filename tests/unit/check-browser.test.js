import { describe, expect, it, vi } from 'vitest';
import {
    ISSUE_TITLE,
    MAX_AGE_HOURS,
    evaluateBrowserCheck,
    issueBody,
    pageProblems,
    reportRegression,
} from '../../scripts/check-browser.mjs';
import { browserPageProblems } from '../../modules/status-page.js';

const NOW = new Date('2026-12-06T07:20:00Z');
const clean = { ok: true, csp: 0, errors: 0, lcpMs: 900, cls: 0.01, bfcache: null };
const run = pages => ({ browserCheck: { at: '2026-12-06 06:30:12', pages } });

describe('pageProblems', () => {
    it('finds nothing on a clean page', () => {
        expect(pageProblems(clean)).toEqual([]);
    });

    it('names each problem', () => {
        expect(
            pageProblems({ ok: true, csp: 2, errors: 1, lcpMs: 3100, cls: 0.25, bfcache: false })
        ).toEqual([
            '2 policy violations',
            '1 console error',
            'slow main content (LCP 3100 ms)',
            'layout shift 0.25',
            'not restored from the back/forward cache',
        ]);
    });

    it('says only that a page did not load', () => {
        expect(pageProblems({ ...clean, ok: false, lcpMs: null, cls: null })).toEqual([
            'did not load',
        ]);
    });

    it('agrees with the status page on what counts as a problem', () => {
        const cases = [
            clean,
            { ...clean, ok: false },
            { ...clean, csp: 1 },
            { ...clean, errors: 3 },
            { ...clean, lcpMs: 2500 },
            { ...clean, lcpMs: 2501 },
            { ...clean, cls: 0.1 },
            { ...clean, cls: 0.11 },
            { ...clean, bfcache: true },
            { ...clean, bfcache: false },
        ];
        for (const page of cases) {
            expect(pageProblems(page).length, JSON.stringify(page)).toBe(
                browserPageProblems(page).length
            );
        }
    });
});

describe('evaluateBrowserCheck', () => {
    it('reports nothing for a clean, recent run', () => {
        const result = evaluateBrowserCheck(run([{ page: 'home', ...clean }]), NOW);
        expect(result.problems).toEqual([]);
        expect(result.summary).toContain('0 hours ago');
    });

    it('labels each problem with its page', () => {
        const { problems } = evaluateBrowserCheck(
            run([
                { page: 'home', ...clean, bfcache: false },
                { page: 'post', ...clean, errors: 1 },
            ]),
            NOW
        );
        expect(problems).toEqual([
            'Home page: not restored from the back/forward cache',
            'Newest post: 1 console error',
        ]);
    });

    it('reports a check that has stopped', () => {
        const stale = {
            browserCheck: { at: '2026-12-04 06:30:00', pages: [{ page: 'home', ...clean }] },
        };
        const { problems } = evaluateBrowserCheck(stale, NOW);
        expect(problems[0]).toMatch(/has not run for 48 hours/);
        expect(48).toBeGreaterThanOrEqual(MAX_AGE_HOURS);
    });

    it('is not a regression when the section is missing or nothing has run yet', () => {
        expect(evaluateBrowserCheck(null, NOW).problems).toEqual([]);
        expect(evaluateBrowserCheck({ browserCheck: null }, NOW).problems).toEqual([]);
        expect(
            evaluateBrowserCheck({ browserCheck: { at: null, pages: [] } }, NOW).problems
        ).toEqual([]);
    });
});

describe('reportRegression', () => {
    const problems = ['Home page: 1 console error'];
    const stats = run([{ page: 'home', ...clean, errors: 1 }]);

    it('does nothing without problems, and never asks GitHub', () => {
        const runner = vi.fn();
        expect(reportRegression({ stats, problems: [], create: true, run: runner })).toBe(
            'nothing to report'
        );
        expect(runner).not.toHaveBeenCalled();
    });

    it('opens one issue when none is open', () => {
        const runner = vi.fn((_command, args) => (args[1] === 'list' ? '[]' : ''));
        expect(reportRegression({ stats, problems, create: true, run: runner })).toBe('opened');
        const create = runner.mock.calls.find(([, args]) => args[1] === 'create')[1];
        expect(create).toContain(ISSUE_TITLE);
        expect(create.at(-1)).toContain('- Home page: 1 console error');
    });

    it('leaves an open issue alone', () => {
        const runner = vi.fn(() => JSON.stringify([{ title: ISSUE_TITLE }]));
        expect(reportRegression({ stats, problems, create: true, run: runner })).toBe(
            'already open'
        );
        expect(runner).toHaveBeenCalledTimes(1);
        expect(runner.mock.calls[0][1]).toContain('open');
    });

    it('opens nothing on a dry run', () => {
        const runner = vi.fn(() => '[]');
        expect(reportRegression({ stats, problems, create: false, run: runner })).toBe(
            'would open'
        );
        expect(runner).toHaveBeenCalledTimes(1);
    });
});

describe('issueBody', () => {
    it('lists the problems and the whole run', () => {
        const body = issueBody(run([{ page: 'post', ...clean, bfcache: null }]), ['x']);
        expect(body).toContain('- x');
        expect(body).toContain('| Newest post | yes | 0 | 0 | 900 | 0.01 | - |');
    });
});
