/**
 * The changelog page (/changelog/, #451): rendered from data/changelog.json, linked from the
 * footers, with a feed, readable on a phone and clean under axe in both themes.
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

test('the page lists the changes by month, each linked to its pull request', async ({ page }) => {
    await page.goto('/changelog/');
    await expect(
        page.getByRole('heading', { level: 1, name: 'What changed on this site' })
    ).toBeVisible();
    expect(await page.locator('.log-month').count()).toBeGreaterThan(0);
    const first = page.locator('.log-entry a').first();
    await expect(first).toHaveAttribute(
        'href',
        /^https:\/\/github\.com\/and3rn3t\/and3rn3t\/pull\/\d+$/
    );
});

test('the feed is served as Atom and linked from the page', async ({ page, request }) => {
    await page.goto('/changelog/');
    await expect(
        page.locator('link[rel="alternate"][type="application/atom+xml"]')
    ).toHaveAttribute('href', '/changelog/feed.xml');
    const feed = await (await request.get('/changelog/feed.xml')).text();
    expect(feed).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
});

test('the home page and the generated pages link the changelog', async ({ page }) => {
    for (const from of ['/', '/status/']) {
        await page.goto(from);
        await expect(
            page.locator('footer').getByRole('link', { name: 'Changelog' })
        ).toHaveAttribute('href', '/changelog/');
    }
});

test('on a phone nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/changelog/');
    const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
});

for (const theme of ['light', 'dark']) {
    test(`the changelog has no axe violations in the ${theme} theme`, async ({ page }) => {
        await page.addInitScript(value => localStorage.setItem('theme', value), theme);
        await page.goto('/changelog/');
        const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .exclude('iframe[src*="cloudflare"]')
            .analyze();
        expect(results.violations).toEqual([]);
    });
}
