/**
 * Per-page share cards (#407): which pages get one, what each says, and that every page that has
 * a rendered card uses it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardDate, pageCards, postCardPath, projectCardPath } from '../../scripts/og-pages.mjs';
import { projectPages } from '../../modules/utils/projects.js';

const ROOT = join(import.meta.dirname, '..', '..');
const read = file => readFileSync(join(ROOT, file), 'utf8');
const json = file => JSON.parse(read(file));
const ogImage = html => html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];

describe('cardDate', () => {
    it('writes the day, the month in short and the year, the same in every locale', () => {
        expect(cardDate('2026-11-13')).toBe('13 Nov 2026');
        expect(cardDate('2026-01-02')).toBe('2 Jan 2026');
    });

    it('is empty for a date it cannot read', () => {
        expect(cardDate('soon')).toBe('');
        expect(cardDate(undefined)).toBe('');
    });
});

describe('pageCards', () => {
    const cards = pageCards(ROOT);
    const posts = json('posts-data.json').posts;
    const pages = projectPages(json('projects-data.json'), json('github-data.json'));

    it('has one card per post', () => {
        for (const post of posts) {
            const card = cards.find(entry => entry.path === postCardPath(post.slug));
            expect(card, post.slug).toBeDefined();
            expect(card.title).toBe(post.title);
            expect(card.kicker).toMatch(/^POST · \d{1,2} [A-Z][a-z]{2} \d{4}/);
        }
    });

    // A project with a screenshot already has its own crop (images/projects/<name>-og.jpg)
    it('has one card per project page without a screenshot card of its own', () => {
        for (const view of pages) {
            const own =
                view.screenshot &&
                existsSync(join(ROOT, `images/projects/${view.screenshot.name}-og.jpg`));
            const card = cards.find(entry => entry.path === projectCardPath(view.pageSlug));
            expect(Boolean(card), view.pageSlug).toBe(!own);
            if (card) expect(card.kicker).toBe(`PROJECT · ${view.language.toUpperCase()}`);
        }
    });

    it('never gives two pages the same file', () => {
        const paths = cards.map(card => card.path);
        expect(new Set(paths).size).toBe(paths.length);
    });

    // generate:og renders them and the data workflow commits them; a card listed but not in the
    // repository means the renderer was not run (pnpm generate:og)
    it('are all rendered and committed', () => {
        for (const card of cards) expect(existsSync(join(ROOT, card.path)), card.path).toBe(true);
    });
});

describe('the pages use their own card', () => {
    it.each(json('posts-data.json').posts.map(post => post.slug))('posts/%s', slug => {
        expect(ogImage(read(`posts/${slug}/index.html`))).toBe(
            `https://andernet.dev${postCardPath(slug)}`
        );
    });

    it('every project page has a card of its own, a screenshot crop or a rendered card', () => {
        for (const view of projectPages(json('projects-data.json'), json('github-data.json'))) {
            const image = ogImage(read(`projects/${view.pageSlug}/index.html`));
            expect(image, view.pageSlug).not.toBe('https://andernet.dev/og/default.png');
        }
    });
});
