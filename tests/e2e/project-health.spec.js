/**
 * The project health line (#449): the cards and the project pages fill it from repo-health.json,
 * without moving anything, and a failed load leaves it empty.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures.js';

const { repos } = JSON.parse(readFileSync('repo-health.json', 'utf8'));
const withCi = Object.entries(repos).find(([, health]) => health.ci === 'passing');

test('a project page fills its health line from repo-health.json', async ({ page }) => {
    test.skip(!withCi, 'no repository with passing CI in repo-health.json');
    const [name] = withCi;
    await page.goto(`/projects/${name.toLowerCase()}/`);
    const line = page.locator(`[data-health="${name}"]`);
    await expect(line).toContainText('CI passing');
    await expect(line).toContainText('updated');
});

test('the project cards fill their lines once the section is near', async ({ page }) => {
    await page.goto('/');
    await page.locator('#projects').scrollIntoViewIfNeeded();
    const filled = page.locator('#projects [data-health]:not(:empty)');
    await expect(filled.first()).toBeVisible();
});

test('the line keeps its height before and after it is filled', async ({ page }) => {
    test.skip(!withCi, 'no repository with passing CI in repo-health.json');
    const [name] = withCi;
    let release;
    await page.route('**/repo-health.json', async route => {
        await new Promise(resolve => {
            release = resolve;
        });
        await route.continue();
    });
    await page.goto(`/projects/${name.toLowerCase()}/`);
    const line = page.locator(`[data-health="${name}"]`);
    await expect.poll(() => release !== undefined).toBe(true);
    const before = await line.boundingBox();
    expect(before.height).toBeGreaterThan(0);
    release();
    await expect(line).toContainText('CI passing');
    expect((await line.boundingBox()).height).toBe(before.height);
});

test('a failed load leaves the line empty', async ({ page }) => {
    await page.route('**/repo-health.json', route => route.fulfill({ status: 503, body: '' }));
    await page.goto('/projects/health/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-health]')).toBeEmpty();
});
