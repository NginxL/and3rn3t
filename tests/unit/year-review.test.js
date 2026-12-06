/**
 * The year-in-review collector (scripts/year-review.mjs) and page (scripts/templates/year-page.mjs),
 * #448: the sums, what is left out (private and forked repositories), and what the page says.
 */
import { describe, expect, it } from 'vitest';

import { buildYear, summarizeCalendar, topLanguages } from '../../scripts/year-review.mjs';
import { dayLevels, renderYearPage } from '../../scripts/templates/year-page.mjs';
import { renderYearLink } from '../../scripts/templates/chrome.mjs';

const day = (date, count) => ({ date, contributionCount: count });

const repo = (name, extra = {}) => ({
    name,
    url: `https://github.com/and3rn3t/${name}`,
    isPrivate: false,
    isFork: false,
    primaryLanguage: { name: 'TypeScript' },
    description: `${name} <b>bold</b>`,
    createdAt: '2026-03-04T10:00:00Z',
    ...extra,
});

const graphql = () => ({
    user: {
        contributionsCollection: {
            totalCommitContributions: 30,
            totalPullRequestContributions: 4,
            totalIssueContributions: 2,
            totalPullRequestReviewContributions: 1,
            contributionCalendar: {
                totalContributions: 37,
                weeks: [
                    // The calendar starts in the last week of the year before
                    {
                        contributionDays: [
                            day('2025-12-31', 9),
                            day('2026-01-01', 3),
                            day('2026-01-02', 5),
                        ],
                    },
                    { contributionDays: [day('2026-01-03', 0), day('2026-02-01', 29)] },
                ],
            },
            commitContributionsByRepository: [
                {
                    repository: repo('site', { primaryLanguage: { name: 'JavaScript' } }),
                    contributions: { totalCount: 10 },
                },
                {
                    repository: repo('secret', { isPrivate: true }),
                    contributions: { totalCount: 99 },
                },
                { repository: repo('app'), contributions: { totalCount: 20 } },
            ],
            repositoryContributions: {
                nodes: [
                    { repository: repo('app', { createdAt: '2026-05-01T00:00:00Z' }) },
                    { repository: repo('hidden', { isPrivate: true }) },
                    { repository: repo('forked', { isFork: true }) },
                    { repository: repo('site') },
                ],
            },
        },
    },
    site: { issueCount: 12 },
});

const posts = [
    { slug: 'later', title: 'Later', date: '2026-06-01', content: 'x' },
    { slug: 'old', title: 'Old', date: '2025-06-01', content: 'x' },
    { slug: 'first', title: 'First', date: '2026-02-01', content: 'x' },
];

describe('summarizeCalendar', () => {
    it('finds the busiest day and week, the longest streak and the months', () => {
        const days = [
            { date: '2026-01-01', count: 1 },
            { date: '2026-01-02', count: 4 },
            { date: '2026-01-03', count: 0 },
            { date: '2026-01-04', count: 2 },
            { date: '2026-01-05', count: 2 },
            { date: '2026-01-06', count: 2 },
            { date: '2026-01-07', count: 0 },
            { date: '2026-02-01', count: 7 },
        ];
        const summary = summarizeCalendar(days);
        expect(summary.busiestDay).toEqual({ date: '2026-02-01', count: 7 });
        expect(summary.busiestWeek).toEqual({ start: '2026-01-01', count: 11 });
        expect(summary.longestStreak).toBe(3);
        expect(summary.activeDays).toBe(6);
        expect(summary.months.slice(0, 3)).toEqual([11, 7, 0]);
    });

    it('has no busiest day in an empty year', () => {
        const summary = summarizeCalendar([{ date: '2026-01-01', count: 0 }]);
        expect(summary.busiestDay).toBeNull();
        expect(summary.busiestWeek).toBeNull();
    });
});

describe('topLanguages', () => {
    it('weights each language by commits and gives a share', () => {
        expect(
            topLanguages([
                { language: 'Swift', commits: 1 },
                { language: 'Python', commits: 3 },
                { language: null, commits: 50 },
            ])
        ).toEqual([
            { name: 'Python', commits: 3, share: 75 },
            { name: 'Swift', commits: 1, share: 25 },
        ]);
    });
});

describe('buildYear', () => {
    const review = buildYear({
        year: 2026,
        data: graphql(),
        posts,
        now: new Date('2026-12-06T12:00:00Z'),
    });

    it('keeps only the days of the year', () => {
        expect(review.calendar.days.map(d => d.date)).not.toContain('2025-12-31');
        expect(review.calendar.days).toHaveLength(4);
    });

    it('never lets a private or forked repository in', () => {
        const text = JSON.stringify(review);
        expect(text).not.toContain('secret');
        expect(text).not.toContain('hidden');
        expect(review.started.map(r => r.name)).toEqual(['site', 'app']);
        expect(review.topRepositories.map(r => r.name)).toEqual(['app', 'site']);
        expect(review.totals.repositories).toBe(2);
    });

    it('lists the year’s posts oldest first, and the site’s merged pull requests', () => {
        expect(review.posts.map(p => p.slug)).toEqual(['first', 'later']);
        expect(review.posts[0]).not.toHaveProperty('content');
        expect(review.site.pullRequestsMerged).toBe(12);
    });

    it('is not final until the year is over', () => {
        expect(review.final).toBe(false);
        expect(review.asOf).toBe('2026-12-06');
        const done = buildYear({
            year: 2026,
            data: graphql(),
            posts,
            now: new Date('2027-01-01T06:00:00Z'),
        });
        expect(done.final).toBe(true);
        expect(done.asOf).toBe('2026-12-31');
    });
});

describe('dayLevels', () => {
    it('is 0 for a quiet day and 1 to 4 by quartile otherwise', () => {
        const levels = dayLevels([0, 1, 2, 3, 4, 5, 6, 7, 8].map(count => ({ count })));
        expect(levels[0]).toBe(0);
        expect(levels[1]).toBe(1);
        expect(levels[8]).toBe(4);
        expect(levels.every(level => level >= 0 && level <= 4)).toBe(true);
    });

    it('is all 0 for a year with no contributions', () => {
        expect(dayLevels([{ count: 0 }, { count: 0 }])).toEqual([0, 0]);
    });
});

describe('renderYearPage', () => {
    const review = buildYear({
        year: 2026,
        data: graphql(),
        posts,
        now: new Date('2026-12-06T12:00:00Z'),
    });
    const html = renderYearPage({
        review,
        projectPages: new Map([['app', '/projects/app/']]),
        years: [2026, 2025],
    });

    it('says the year is not over yet, and to which day the numbers run', () => {
        expect(html).toContain('The year isn’t over');
        expect(html).toContain('6 Dec 2026');
    });

    it('links a repository to its project page when it has one, else to GitHub', () => {
        expect(html).toContain('href="/projects/app/"');
        expect(html).toContain('href="https://github.com/and3rn3t/site"');
    });

    it('escapes what came from GitHub', () => {
        expect(html).not.toContain('<b>bold</b>');
        expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    });

    it('links the previous year, and has its own canonical address', () => {
        expect(html).toContain('href="/year/2025/"');
        expect(html).toContain('<link rel="canonical" href="https://andernet.dev/year/2026/" />');
    });

    it('loads no script of its own beyond the shared page scripts', () => {
        const sources = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
        expect(sources.sort()).toEqual([
            '/modules/page-transitions.js',
            '/modules/post-page.js',
            'https://static.cloudflareinsights.com/beacon.min.js',
        ]);
    });
});

describe('renderYearLink', () => {
    it('links the newest year, or nothing before there is one', () => {
        expect(renderYearLink([2027, 2026])).toContain('href="/year/2027/"');
        expect(renderYearLink([])).toBe('');
    });
});

describe('what reaches the file from the API', () => {
    it('builds addresses from the name and drops a name that is not a repository name', () => {
        const data = graphql();
        data.user.contributionsCollection.commitContributionsByRepository.push({
            repository: repo('bad"name', { url: 'javascript:alert(1)' }),
            contributions: { totalCount: 5 },
        });
        data.user.contributionsCollection.commitContributionsByRepository[0].repository.url =
            'https://evil.example/';
        const review = buildYear({
            year: 2026,
            data,
            posts,
            now: new Date('2026-12-06T00:00:00Z'),
        });
        const text = JSON.stringify(review);
        expect(text).not.toContain('bad"name');
        expect(text).not.toContain('evil.example');
        expect(text).not.toContain('javascript:');
        expect(review.topRepositories.find(r => r.name === 'site').url).toBe(
            'https://github.com/and3rn3t/site'
        );
    });

    it('turns a count that is not a whole number into 0', () => {
        const data = graphql();
        data.user.contributionsCollection.totalCommitContributions = '30<script>';
        const review = buildYear({
            year: 2026,
            data,
            posts,
            now: new Date('2026-12-06T00:00:00Z'),
        });
        expect(review.totals.commits).toBe(0);
    });
});
