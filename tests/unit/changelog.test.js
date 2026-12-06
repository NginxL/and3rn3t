/**
 * The changelog (scripts/update-changelog.mjs, scripts/templates/changelog-page.mjs, #451): which
 * pull requests make it in, how a title becomes a line, and the page and feed built from them.
 */
import { describe, expect, it } from 'vitest';

import { buildChangelog, classify } from '../../scripts/update-changelog.mjs';
import {
    byMonth,
    renderChangelogFeed,
    renderChangelogPage,
} from '../../scripts/templates/changelog-page.mjs';

const pr = (title, extra = {}) => ({
    number: 7,
    title,
    body: '',
    mergedAt: '2026-12-05T10:00:00Z',
    url: 'https://github.com/and3rn3t/and3rn3t/pull/7',
    author: { login: 'and3rn3t', __typename: 'User' },
    labels: { nodes: [] },
    ...extra,
});

describe('classify', () => {
    it.each([
        ['feat(year): a year page (#448)', 'Added', 'A year page'],
        ['fix: the probe', 'Fixed', 'The probe'],
        ['perf(sw): navigation preload', 'Faster', 'Navigation preload'],
        ['Redesign the main page', 'Changed', 'Redesign the main page'],
        ['feat(worker): an MCP server (Phase 11.3)', 'Added', 'An MCP server'],
        [
            'feat: show_project as an MCP App (13.10 spike, not for deploy)',
            'Added',
            'show_project as an MCP App',
        ],
    ])('%s is %s: %s', (title, section, text) => {
        expect(classify(pr(title))).toMatchObject({ section, text, date: '2026-12-05' });
    });

    it.each(['chore: bump', 'docs: README', 'refactor: x', 'ci: y', 'test: z', 'style: w'])(
        'leaves out %s',
        title => {
            expect(classify(pr(title))).toBeNull();
        }
    );

    it('leaves out bots, and PRs labelled no-changelog', () => {
        expect(
            classify(pr('feat: x', { author: { login: 'renovate', __typename: 'Bot' } }))
        ).toBeNull();
        expect(classify(pr('feat: x', { author: { login: 'dependabot[bot]' } }))).toBeNull();
        expect(classify(pr('feat: x', { author: null }))).toBeNull();
        expect(
            classify(pr('feat: x', { labels: { nodes: [{ name: 'no-changelog' }] } }))
        ).toBeNull();
    });

    it('keeps a feature even when the labeler marked it `dependencies`', () => {
        expect(
            classify(pr('feat: x', { labels: { nodes: [{ name: 'dependencies' }] } }))
        ).not.toBeNull();
    });

    it('takes a Changelog: line over the title, and skips on "Changelog: skip"', () => {
        expect(
            classify(pr('feat: jargon', { body: 'Intro\r\nChangelog: Plain words.\r\n' })).text
        ).toBe('Plain words.');
        expect(classify(pr('feat: x', { body: 'changelog: SKIP' }))).toBeNull();
    });

    it('builds the address from the number, not from the API', () => {
        expect(classify(pr('feat: x', { number: 42, url: 'https://evil.example/' })).url).toBe(
            'https://github.com/and3rn3t/and3rn3t/pull/42'
        );
    });
});

describe('buildChangelog', () => {
    it('is newest first, then by PR number', () => {
        const entries = buildChangelog([
            pr('feat: old', { number: 1, mergedAt: '2026-11-01T00:00:00Z' }),
            pr('feat: same day, lower', { number: 2 }),
            pr('chore: out', { number: 4 }),
            pr('fix: same day, higher', { number: 3 }),
        ]);
        expect(entries.map(entry => entry.number)).toEqual([3, 2, 1]);
    });
});

const entries = [
    {
        number: 3,
        date: '2026-12-05',
        section: 'Added',
        text: 'A <b>thing</b> & more',
        url: 'https://github.com/and3rn3t/and3rn3t/pull/3',
    },
    {
        number: 2,
        date: '2026-12-01',
        section: 'Fixed',
        text: 'A fix',
        url: 'https://github.com/and3rn3t/and3rn3t/pull/2',
    },
    {
        number: 1,
        date: '2026-11-20',
        section: 'Faster',
        text: 'Speed',
        url: 'https://github.com/and3rn3t/and3rn3t/pull/1',
    },
];

describe('the page and the feed', () => {
    it('groups by month, newest first', () => {
        expect(byMonth(entries).map(([key, items]) => [key, items.length])).toEqual([
            ['2026-12', 2],
            ['2026-11', 1],
        ]);
    });

    it('renders months as sections and escapes the text', () => {
        const html = renderChangelogPage(entries);
        expect(html).toContain(
            '<h2 class="log-month__title" id="month-2026-12">December 2026</h2>'
        );
        expect(html).toContain('A &lt;b&gt;thing&lt;/b&gt; &amp; more');
        expect(html).not.toContain('<b>thing</b>');
        expect(html).toContain('<link rel="alternate" type="application/atom+xml"');
        expect(html).toContain(
            '<time class="log-entry__date" datetime="2026-12-05">5 Dec 2026</time>'
        );
    });

    it('writes an Atom feed with one entry per line, escaped, updated at the newest', () => {
        const feed = renderChangelogFeed(entries);
        expect(feed).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
        expect(feed).toContain('<updated>2026-12-05T00:00:00Z</updated>');
        expect(feed).toContain('<title>Added: A &lt;b&gt;thing&lt;/b&gt; &amp; more</title>');
        expect(feed.match(/<entry>/g)).toHaveLength(3);
    });
});
