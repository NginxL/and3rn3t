/**
 * Contact section e2e tests
 *
 * The guestbook (and its tabs and Turnstile captcha) was retired on 2026-12-04. What is left is
 * the message form, shown on its own; old `#guestbook` links still land on it.
 */
import { test, expect } from './fixtures.js';

test('the message form is shown on its own, with no tabs and no captcha script', async ({
    page,
}) => {
    await page.goto('/');
    await expect(page.locator('#contact-panel-message')).toBeVisible();
    await expect(page.locator('#contact-form')).toBeVisible();
    await expect(page.locator('#contact [role="tablist"]')).toHaveCount(0);
    await expect(page.locator('#guestbook-form')).toHaveCount(0);
    await page.locator('#contact').scrollIntoViewIfNeeded();
    expect(await page.locator('script[src*="challenges.cloudflare.com"]').count()).toBe(0);
});

test('an old #guestbook link lands on the message form', async ({ page }) => {
    await page.goto('/#guestbook');
    await expect(page.locator('#guestbook')).toBeInViewport();
    await expect(page.locator('#guestbook #contact-form')).toBeVisible();
});
