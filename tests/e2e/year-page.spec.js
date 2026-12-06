/**
 * The year-in-review page (/year/<yyyy>/, #448): rendered from data/years/<yyyy>.json with no
 * script, linked from the footers, readable on a phone and clean under axe in both themes.
 */
import { readdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

const years = readdirSync('data/years')
    .map(file => /^(\d{4})\.json$/.exec(file)?.[1])
    .filter(Boolean)
    .sort()
    .reverse();
const year = years[0];
const path = `/year/${year}/`;

test.skip(!year, 'no year-in-review data yet');

test('the page shows the year, its totals and a cell for every day', async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: `${year} in code` })).toBeVisible();
    await expect(page.locator('.stat-grid').first().locator('.stat')).toHaveCount(4);
    const days = await page.locator('.year-cal > .year-cal__day').count();
    expect(days).toBeGreaterThan(300);
    expect(days).toBeLessThanOrEqual(366);
    await expect(page.getByRole('img', { name: new RegExp(`A calendar of ${year}`) })).toHaveCount(
        1
    );
    await expect(page.locator('#months-title ~ .meter-list > li')).toHaveCount(12);
});

test('the home page and the generated pages link the newest year', async ({ page }) => {
    for (const from of ['/', '/status/']) {
        await page.goto(from);
        await expect(
            page.locator('footer').getByRole('link', { name: `${year} in review` })
        ).toHaveAttribute('href', path);
    }
});

test('on a phone only the calendar scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
});

for (const theme of ['light', 'dark']) {
    test(`the year page has no axe violations in the ${theme} theme`, async ({ page }) => {
        await page.addInitScript(value => localStorage.setItem('theme', value), theme);
        await page.goto(path);
        const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .exclude('iframe[src*="cloudflare"]')
            .analyze();
        expect(results.violations).toEqual([]);
    });
}
