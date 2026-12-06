/**
 * The tech radar page (/radar/, #454): rendered from data/radar.json, linked from the footers,
 * readable on a phone and clean under axe in both themes.
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

test('the page draws the radar and lists every blip by number', async ({ page }) => {
    await page.goto('/radar/');
    await expect(page.getByRole('heading', { level: 1, name: 'What I build with' })).toBeVisible();
    const blips = await page.locator('.radar-blip').count();
    expect(blips).toBeGreaterThan(0);
    await expect(page.locator('.radar-entry')).toHaveCount(blips);
    // The repositories open from the entry's summary
    const first = page.locator('.radar-entry details').first();
    await first.locator('summary').click();
    await expect(first.locator('a').first()).toHaveAttribute(
        'href',
        /^https:\/\/github\.com\/and3rn3t\//
    );
});

test('the home page and the generated pages link the radar', async ({ page }) => {
    for (const from of ['/', '/changelog/']) {
        await page.goto(from);
        await expect(
            page.locator('footer').getByRole('link', { name: 'Tech radar' })
        ).toHaveAttribute('href', '/radar/');
    }
});

test('on a phone nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/radar/');
    const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
});

for (const theme of ['light', 'dark']) {
    test(`the radar has no axe violations in the ${theme} theme`, async ({ page }) => {
        await page.addInitScript(value => localStorage.setItem('theme', value), theme);
        await page.goto('/radar/');
        // Open every entry so the repository links are checked too
        await page.evaluate(() =>
            document.querySelectorAll('.radar-entry details').forEach(d => (d.open = true))
        );
        const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .exclude('iframe[src*="cloudflare"]')
            .analyze();
        expect(results.violations).toEqual([]);
    });
}
