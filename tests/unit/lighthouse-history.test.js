/**
 * The Lighthouse trend (#453): rows from the artifact's reports (scripts/update-lighthouse-history.mjs)
 * and the per-form-factor trends /status/ draws from them (modules/status-page.js).
 */
import { describe, expect, it } from 'vitest';

import { KEEP, mergeRows, rowFromReports } from '../../scripts/update-lighthouse-history.mjs';
import { TREND_POINTS, lighthouseTrends } from '../../modules/status-page.js';

const report = (performance, extra = {}) => ({
    fetchTime: '2026-12-06T08:00:00.000Z',
    finalDisplayedUrl: 'https://andernet.dev/',
    configSettings: { formFactor: 'mobile' },
    categories: {
        performance: { score: performance },
        accessibility: { score: 1 },
        'best-practices': { score: 0.96 },
        seo: { score: 0.92 },
    },
    audits: {
        'largest-contentful-paint': { numericValue: 2401.4 },
        'cumulative-layout-shift': { numericValue: 0.00012 },
        'total-blocking-time': { numericValue: 50.6 },
    },
    ...extra,
});

const source = { runId: 9, sha: 'abcdef123456', workflow: 'lighthouse.yml' };

describe('rowFromReports', () => {
    it('takes the run with the median performance score', () => {
        const row = rowFromReports([report(0.74), report(0.97), report(0.95)], source);
        expect(row).toEqual({
            date: '2026-12-06',
            runId: 9,
            sha: 'abcdef1',
            workflow: 'lighthouse.yml',
            formFactor: 'mobile',
            performance: 95,
            accessibility: 100,
            bestPractices: 96,
            seo: 92,
            lcpMs: 2401,
            cls: 0,
            tbtMs: 51,
        });
    });

    it('reads the form factor, and ignores pages other than the home page', () => {
        const desktop = report(0.99, { configSettings: { formFactor: 'desktop' } });
        expect(rowFromReports([desktop], source).formFactor).toBe('desktop');
        const other = report(0.5, { finalDisplayedUrl: 'https://andernet.dev/status/' });
        expect(rowFromReports([other], source)).toBeNull();
    });
});

describe('mergeRows', () => {
    const row = (runId, formFactor, date = '2026-12-01') => ({ runId, formFactor, date });

    it('keeps one row per run and form factor, oldest first', () => {
        const merged = mergeRows(
            [row(2, 'desktop', '2026-12-02'), row(1, 'desktop')],
            [row(2, 'desktop', '2026-12-02'), row(2, 'mobile', '2026-12-02')]
        );
        expect(merged.map(r => `${r.runId}-${r.formFactor}`)).toEqual([
            '1-desktop',
            '2-desktop',
            '2-mobile',
        ]);
    });

    it(`keeps the last ${KEEP} of each form factor`, () => {
        const many = Array.from({ length: KEEP + 5 }, (_, i) =>
            row(
                i,
                'desktop',
                `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`
            )
        );
        const merged = mergeRows([], [...many, row(999, 'mobile', '2026-01-01')]);
        expect(merged.filter(r => r.formFactor === 'desktop')).toHaveLength(KEEP);
        expect(merged.find(r => r.runId === 0)).toBeUndefined();
        expect(merged.find(r => r.runId === 999)).toBeDefined();
    });
});

describe('lighthouseTrends', () => {
    it('gives the latest scores and up to the last points per form factor', () => {
        const runs = Array.from({ length: TREND_POINTS + 3 }, (_, i) => ({
            formFactor: 'desktop',
            date: '2026-12-01',
            performance: 80 + (i % 20),
            accessibility: 100,
            bestPractices: 100,
            seo: 92,
        }));
        const [desktop, ...rest] = lighthouseTrends({ runs });
        expect(rest).toEqual([]);
        expect(desktop.label).toBe('Desktop');
        const performance = desktop.categories.find(c => c.field === 'performance');
        expect(performance.points).toHaveLength(TREND_POINTS);
        expect(performance.value).toBe(runs.at(-1).performance);
    });

    it('is empty without data', () => {
        expect(lighthouseTrends(null)).toEqual([]);
        expect(lighthouseTrends({ runs: 'nope' })).toEqual([]);
    });
});
