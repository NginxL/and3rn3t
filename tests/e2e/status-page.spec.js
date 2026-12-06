import AxeBuilder from '@axe-core/playwright';
import { test, expect, STATS_FIXTURE } from './fixtures.js';

const STATS = /\/stats$/;

test.describe('the status page', () => {
    test('draws the numbers from /stats', async ({ page }) => {
        await page.goto('/status/');
        await expect(page.locator('[data-verdict-label]')).toHaveText('Responding');
        await expect(page.locator('[data-stat="error-24h"]')).toHaveText('0%');
        await expect(page.locator('[data-stat="error-7d"]')).toHaveText('Last 7 days: 0.42%');
        await expect(page.locator('[data-stat="p50-24h"]')).toHaveText('<1 ms');
        await expect(page.locator('[data-stat="agent-share"]')).toHaveText('22%');
        await expect(page.locator('[data-stat="signed-share"]')).toHaveText('4%');
        await expect(page.locator('[data-stat="signed-note"]')).toHaveText(
            'of agent calls, last 7 days'
        );
        await expect(page.locator('[data-vitals] .meter')).toHaveCount(4);
        await expect(page.locator('[data-rank="crawlers"] .rank__row')).toHaveCount(3);
        await expect(page.locator('[data-rank="tools"]')).toContainText('1 failed');
    });

    test('draws the Lighthouse trend from lighthouse-history.json', async ({ page }) => {
        await page.route('**/lighthouse-history.json', route =>
            route.fulfill({
                json: {
                    runs: [
                        {
                            date: '2026-12-01',
                            runId: 1,
                            sha: 'aaaaaaa',
                            formFactor: 'desktop',
                            performance: 99,
                            accessibility: 100,
                            bestPractices: 100,
                            seo: 92,
                            lcpMs: 700,
                            cls: 0,
                            tbtMs: 0,
                        },
                        {
                            date: '2026-12-02',
                            runId: 2,
                            sha: 'bbbbbbb',
                            formFactor: 'desktop',
                            performance: 85,
                            accessibility: 100,
                            bestPractices: 100,
                            seo: 92,
                            lcpMs: 900,
                            cls: 0,
                            tbtMs: 10,
                        },
                    ],
                },
            })
        );
        await page.goto('/status/');
        const box = page.locator('[data-lighthouse]');
        await expect(box.getByRole('heading', { name: 'Desktop' })).toBeVisible();
        await expect(box.locator('.meter')).toHaveCount(4);
        await expect(box.locator('.meter').first()).toHaveAttribute('data-rating', 'over');
        await expect(box.locator('.meter').first()).toContainText('Lowest 85 in the last 2 runs');
        await expect(box).toContainText('Last run 2026-12-02 (bbbbbbb)');
        await expect(box.getByRole('heading', { name: 'Phone' })).toHaveCount(0);
    });

    test('INP, which few visits measure, shows no number rather than an invented one', async ({
        page,
    }) => {
        await page.goto('/status/');
        const inp = page.locator('[data-vitals] .meter').nth(1);
        await expect(inp).toContainText('Interaction to Next Paint');
        await expect(inp).toContainText('Not available yet');
    });

    test('the uptime strip can be read with the keyboard, day by day', async ({ page }) => {
        await page.goto('/status/');
        const strip = page.locator('[data-uptime]');
        const readout = page.locator('[data-uptime-readout]');
        await expect(readout).toContainText('checks passed over the 3 days shown');

        // The days sit on their real dates, ending today
        await strip.focus();
        await expect(readout).toContainText('40 of 40 checks passed (100%).');
        await page.keyboard.press('ArrowLeft');
        await expect(readout).toContainText('280 of 288 checks passed (97.22%).');
        await page.keyboard.press('ArrowLeft');
        await expect(readout).toContainText('288 of 288 checks passed (100%).');
        await page.keyboard.press('ArrowLeft');
        await expect(readout).toContainText('no checks recorded'); // the day before had none

        await page.keyboard.press('Home');
        await expect(readout).toContainText('no checks recorded'); // the oldest slot is empty
        await page.keyboard.press('End');
        await expect(readout).toContainText('40 of 40 checks passed');
    });

    test('hovering a day reads it out too, and the table view carries every day', async ({
        page,
    }) => {
        await page.goto('/status/');
        const days = page.locator('.uptime__day');
        await days.last().hover();
        await expect(page.locator('[data-uptime-readout]')).toContainText('40 of 40 checks passed');

        await page.locator('.status-table summary').click();
        await expect(page.locator('[data-table="uptime"] tbody tr')).toHaveCount(3);
        await expect(page.locator('[data-table="uptime"]')).toContainText('97.22%');
    });

    test('a failed check shows as "Not responding", in words as well as colour', async ({
        page,
    }) => {
        await page.route(STATS, route =>
            route.fulfill({
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' },
                body: JSON.stringify({
                    ...STATS_FIXTURE,
                    uptime: {
                        ...STATS_FIXTURE.uptime,
                        lastProbe: { at: new Date().toISOString(), ok: false },
                    },
                }),
            })
        );
        await page.goto('/status/');
        await expect(page.locator('[data-verdict-label]')).toHaveText('Not responding');
        await expect(page.locator('[data-verdict]')).toHaveAttribute('data-state', 'down');
    });

    test('shows dashes, never zeros, for sections the Worker could not fill', async ({ page }) => {
        await page.route(STATS, route =>
            route.fulfill({
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' },
                body: JSON.stringify({
                    generatedAt: new Date().toISOString(),
                    api: { last24h: null, last7d: null },
                    mcp: null,
                    clients: null,
                    uptime: null,
                    vitals: null,
                    crawlers: null,
                    edge: null,
                }),
            })
        );
        await page.goto('/status/');
        await expect(page.locator('[data-verdict-label]')).toHaveText('No checks recorded yet');
        await expect(page.locator('[data-stat="error-24h"]')).toHaveText('—');
        await expect(page.locator('[data-stat="p95-24h"]')).toHaveText('—');
        await expect(page.locator('[data-stat="agent-share"]')).toHaveText('—');
        await expect(page.locator('[data-stat="signed-share"]')).toHaveText('—');
        await expect(page.locator('[data-vitals]')).not.toContainText(' ms');
    });

    test('shows the report count, and the directives when there are reports', async ({ page }) => {
        await page.goto('/status/');
        await expect(page.locator('[data-stat="csp-7d"]')).toHaveText('0');
        await expect(page.locator('[data-rank="csp"] .rank__row')).toHaveCount(0);

        await page.route(STATS, route =>
            route.fulfill({
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' },
                body: JSON.stringify({
                    ...STATS_FIXTURE,
                    csp: {
                        last7d: 7,
                        since: null,
                        byDirective: [
                            { directive: 'script-src-elem', count: 5 },
                            { directive: 'img-src', count: 2 },
                        ],
                    },
                }),
            })
        );
        await page.goto('/status/');
        await expect(page.locator('[data-stat="csp-7d"]')).toHaveText('7');
        await expect(page.locator('[data-rank="csp"] .rank__row')).toHaveCount(2);
        await expect(page.locator('[data-rank="csp"]')).toContainText('script-src-elem');
    });

    test('shows the script error count, and which scripts when there are some', async ({
        page,
    }) => {
        await page.goto('/status/');
        await expect(page.locator('[data-stat="client-errors-7d"]')).toHaveText('0');
        await expect(page.locator('[data-rank="client-errors"] .rank__row')).toHaveCount(0);

        await page.route(STATS, route =>
            route.fulfill({
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' },
                body: JSON.stringify({
                    ...STATS_FIXTURE,
                    clientErrors: {
                        last7d: 5,
                        top: [
                            { name: 'TypeError', file: '/modules/ui.js', count: 4 },
                            { name: 'NonError', file: 'unknown', count: 1 },
                        ],
                    },
                }),
            })
        );
        await page.goto('/status/');
        await expect(page.locator('[data-stat="client-errors-7d"]')).toHaveText('5');
        const rows = page.locator('[data-rank="client-errors"] .rank__row');
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText('TypeError in ui.js');
        await expect(rows.nth(1)).toContainText('NonError');
    });

    // A zero before reporting existed proves nothing, so until the Worker says it is on, no zero
    test('shows a dash, not a zero, while reporting is not switched on', async ({ page }) => {
        await page.route(STATS, route =>
            route.fulfill({
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' },
                body: JSON.stringify({
                    ...STATS_FIXTURE,
                    csp: { last7d: 0, byDirective: [], since: null },
                }),
            })
        );
        await page.goto('/status/');
        await expect(page.locator('[data-stat="csp-7d"]')).toHaveText('\u2014');
        await expect(page.locator('[data-stat="csp-note"]')).toHaveText(
            'Reporting is not switched on yet.'
        );
    });

    test('says the numbers are unavailable, rather than inventing any, when /stats fails', async ({
        page,
    }) => {
        await page.route(STATS, route => route.fulfill({ status: 503, body: '{}' }));
        await page.goto('/status/');
        await expect(page.locator('[data-verdict-label]')).toHaveText('Numbers unavailable');
        await expect(page.locator('[data-stat="error-24h"]')).toHaveText('—');
    });

    for (const theme of ['light', 'dark']) {
        test(`has no axe violations in the ${theme} theme`, async ({ page }) => {
            await page.addInitScript(value => localStorage.setItem('theme', value), theme);
            await page.goto('/status/');
            await expect(page.locator('[data-verdict-label]')).toHaveText('Responding');
            const results = await new AxeBuilder({ page })
                .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
                .exclude('iframe[src*="cloudflare"]')
                .analyze();
            expect(results.violations).toEqual([]);
        });
    }

    test('is reachable from the footer of the home page and is not wider than the screen on a phone', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 375, height: 800 });
        await page.goto('/');
        await page.locator('.site-footer a[href="/status/"]').first().click();
        await expect(page).toHaveURL(/\/status\/$/);
        await expect(page.locator('[data-verdict-label]')).toHaveText('Responding');
        const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow).toBeLessThanOrEqual(0);
    });
});
