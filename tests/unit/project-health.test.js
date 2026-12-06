/**
 * The project health line (modules/project-health.js, #449): what it says for each state, that
 * it fills only the slots it has data for, and that a failed load leaves the page alone.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { describeHealth, sinceLabel } from '../../modules/project-health.js';

const NOW = Date.parse('2026-12-06T15:00:00Z');

const release = {
    tag: 'v1.2.0',
    date: '2026-11-20',
    url: 'https://github.com/and3rn3t/app/releases/tag/v1.2.0',
};

describe('sinceLabel', () => {
    it.each([
        ['2026-12-06', 'today'],
        ['2026-12-05', 'yesterday'],
        ['2026-12-01', '5 days ago'],
        ['2026-11-15', '3 weeks ago'],
        ['2026-08-01', '4 months ago'],
        ['2025-06-01', 'over a year ago'],
        ['not a date', ''],
    ])('%s is "%s"', (date, label) => {
        expect(sinceLabel(date, NOW)).toBe(label);
    });
});

describe('describeHealth', () => {
    it('names the failing workflows in the title', () => {
        const line = describeHealth({ ci: 'failing', failing: ['Build', 'Test'] }, NOW);
        expect(line.ci).toEqual({
            state: 'failing',
            text: 'CI failing',
            title: 'Failing on the latest commit: Build, Test',
        });
    });

    it('says nothing about CI for a repository without any', () => {
        expect(describeHealth({ ci: null, pushed: '2026-12-06' }, NOW)).toEqual({
            ci: null,
            release: null,
            pushed: 'updated today',
        });
    });

    it('links only a release on GitHub', () => {
        expect(describeHealth({ release }, NOW).release).toEqual({
            text: 'v1.2.0',
            href: release.url,
            title: 'Latest release, 2 weeks ago',
        });
        const elsewhere = { ...release, url: 'javascript:alert(1)' };
        expect(describeHealth({ release: elsewhere }, NOW).release).toBeNull();
    });
});

describe('initProjectHealth', () => {
    // A fresh copy each time: utils/data.js keeps a loaded file for the page's lifetime
    let initProjectHealth;
    beforeEach(async () => {
        vi.resetModules();
        ({ initProjectHealth } = await import('../../modules/project-health.js'));
    });
    afterEach(() => vi.unstubAllGlobals());

    const page = () => {
        document.body.innerHTML = `
            <p class="project-health" data-health="App"></p>
            <p class="project-health" data-health="unknown"></p>`;
        return document.body;
    };

    it('fills the slots it has data for, matching the name without case', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
                Response.json({
                    repos: {
                        app: { ci: 'passing', failing: [], pushed: '2026-12-05', release },
                    },
                })
            )
        );
        const root = page();
        expect(await initProjectHealth(root, NOW)).toBe(1);
        const [known, unknown] = root.querySelectorAll('[data-health]');
        expect(known.textContent).toBe('CI passing · v1.2.0 · updated yesterday');
        expect(known.querySelector('[data-ci]').dataset.ci).toBe('passing');
        expect(known.querySelector('a').getAttribute('href')).toBe(release.url);
        expect(unknown.textContent).toBe('');
    });

    it('leaves every slot empty when the file cannot be loaded', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('missing', { status: 404 }))
        );
        const root = page();
        expect(await initProjectHealth(root, NOW)).toBe(0);
        expect(root.textContent.trim()).toBe('');
    });

    it('does not fetch anything on a page with no slot', async () => {
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
        document.body.innerHTML = '<p>No projects here</p>';
        expect(await initProjectHealth(document.body, NOW)).toBe(0);
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
