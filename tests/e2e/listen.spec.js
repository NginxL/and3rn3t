/**
 * Listening to a post (#456): the player under a post's title loads nothing until play, the
 * audio is served, and the podcast feed lists it. Clean under axe in both themes.
 */
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures.js';

const manifest = JSON.parse(readFileSync('audio/posts/manifest.json', 'utf8'));
const slug = Object.keys(manifest)[0];

test('a post with a reading has a player that loads nothing until play', async ({ page }) => {
    const audioRequests = [];
    page.on('request', request => {
        if (request.url().includes('/audio/')) audioRequests.push(request.url());
    });
    await page.goto(`/posts/${slug}/`);
    const player = page.locator('.post-listen audio');
    await expect(player).toHaveAttribute('preload', 'none');
    await expect(player).toHaveAttribute('src', `/audio/posts/${slug}.mp3`);
    await expect(page.locator('.post-listen figcaption')).toContainText('a generated reading');
    await page.waitForLoadState('networkidle');
    expect(audioRequests).toEqual([]);
});

test('the reading is served as audio, and the feed lists it with its size', async ({ request }) => {
    const audio = await request.get(`/audio/posts/${slug}.mp3`);
    expect(audio.status()).toBe(200);
    expect(audio.headers()['content-type']).toContain('audio/mpeg');
    const feed = await (await request.get('/posts/podcast.xml')).text();
    expect(feed).toContain(`/audio/posts/${slug}.mp3" length="${manifest[slug].bytes}"`);
    expect(feed.match(/<item>/g)).toHaveLength(Object.keys(manifest).length);
});

for (const theme of ['light', 'dark']) {
    test(`a post with a player has no axe violations in the ${theme} theme`, async ({ page }) => {
        await page.addInitScript(value => localStorage.setItem('theme', value), theme);
        await page.goto(`/posts/${slug}/`);
        const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .exclude('iframe[src*="cloudflare"]')
            .analyze();
        expect(results.violations).toEqual([]);
    });
}
