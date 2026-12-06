import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../worker/index.js';
import {
    BROWSER_CHECK_CRON,
    MEASURE,
    bfcacheVerdict,
    checkPages,
    isSiteError,
    pageResult,
    runBrowserCheck,
} from '../../worker/browser-check.js';

const metrics = () => ({ writeDataPoint: vi.fn() });
const points = METRICS => METRICS.writeDataPoint.mock.calls.map(([point]) => point);

/** The post list the Worker reads from the site (site-data.js loadPosts). */
const postsFetch = async () =>
    Response.json({
        posts: [
            { slug: 'older', date: '2026-01-01' },
            { slug: 'newest', date: '2026-11-30' },
        ],
    });

/**
 * A stand-in for a puppeteer browser: each address answers with what `measures` says, and going
 * back reports whether the page came from the back/forward cache.
 */
function fakePuppeteer({
    measures = {},
    restored = true,
    explanations = [{ type: 'PageSupportNeeded', reason: 'WebSocket' }],
    consoleErrors = {},
    failLaunch = false,
} = {}) {
    const browser = { close: vi.fn(async () => {}), visited: [] };
    let current = '';
    const handlers = {};
    const cdpHandlers = {};
    browser.newPage = async () => ({
        evaluateOnNewDocument: vi.fn(async () => {}),
        on: (event, handler) => {
            handlers[event] = handler;
        },
        goto: async url => {
            current = new URL(url).pathname;
            browser.visited.push(current);
            for (let i = 0; i < (consoleErrors[current] ?? 0); i++) {
                handlers.console({ type: () => 'error' });
            }
            handlers.console({ type: () => 'log' });
            return { ok: () => measures[current] !== null };
        },
        createCDPSession: async () => ({
            send: async () => ({}),
            on: (event, handler) => {
                cdpHandlers[event] = handler;
            },
        }),
        goBack: async () => {
            browser.visited.push(`back:${current}`);
            if (!restored) {
                cdpHandlers['Page.backForwardCacheNotUsed']?.({
                    notRestoredExplanations: explanations,
                });
            }
            current = '/';
        },
        evaluate: async () =>
            browser.visited.at(-1)?.startsWith('back:')
                ? { csp: [], lcp: 1, cls: 0, restored }
                : (measures[current] ?? { csp: [], lcp: 812.4, cls: 0.0123, restored: false }),
    });
    return {
        browser,
        launch: vi.fn(async () => {
            if (failLaunch) throw new Error('429 browser time limit exceeded');
            return browser;
        }),
    };
}

beforeEach(() => {
    vi.stubGlobal('fetch', postsFetch);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('the measuring script', () => {
    it('watches violations, LCP, layout shifts and back/forward restores, and answers the view POST', () => {
        expect(MEASURE).toContain('securitypolicyviolation');
        expect(MEASURE).toContain('largest-contentful-paint');
        expect(MEASURE).toContain('layout-shift');
        expect(MEASURE).toContain('event.persisted');
        expect(MEASURE).toContain("method === 'POST'");
        // It must parse: it runs in the page as written
        expect(() => new Function(MEASURE)).not.toThrow();
    });
});

describe('checkPages', () => {
    it('checks the home page, the newest post and the status page', async () => {
        expect(await checkPages({})).toEqual([
            { name: 'home', path: '/' },
            { name: 'post', path: '/posts/newest/' },
            { name: 'status', path: '/status/' },
        ]);
    });

    it('checks the other two when the post list cannot be read', async () => {
        vi.stubGlobal('fetch', async () => new Response('nope', { status: 500 }));
        expect((await checkPages({})).map(page => page.name)).toEqual(['home', 'status']);
    });
});

describe('pageResult', () => {
    it('rounds LCP to the millisecond and the shift to three places', () => {
        expect(pageResult({ csp: ['script-src'], lcp: 812.6, cls: 0.01234 }, 2, true)).toEqual({
            ok: true,
            csp: 1,
            errors: 2,
            lcpMs: 813,
            cls: 0.012,
            bfcache: true,
        });
    });

    it('claims nothing but the errors for a page that did not load', () => {
        expect(pageResult(null, 1, null)).toEqual({
            ok: false,
            csp: 0,
            errors: 1,
            lcpMs: 0,
            cls: 0,
            bfcache: null,
        });
    });
});

describe('isSiteError', () => {
    it('leaves out requests to other origins that failed or were refused', () => {
        expect(
            isSiteError(
                "Access to XMLHttpRequest at 'https://cloudflareinsights.com/cdn-cgi/rum' from origin 'https://andernet.dev' has been blocked by CORS policy",
                'https://andernet.dev/status/'
            )
        ).toBe(false);
        expect(
            isSiteError(
                'Failed to load resource: net::ERR_FAILED',
                'https://cloudflareinsights.com/cdn-cgi/rum'
            )
        ).toBe(false);
    });

    it("counts the site's own failures and everything else", () => {
        expect(
            isSiteError(
                'Failed to load resource: the server responded with a status of 404',
                'https://andernet.dev/main.js'
            )
        ).toBe(true);
        expect(
            isSiteError("Access to fetch at 'https://andernet.dev/api/x' from origin 'null'", '')
        ).toBe(true);
        expect(isSiteError('TypeError: x is undefined', 'https://andernet.dev/main.js')).toBe(true);
        expect(isSiteError('own error', undefined)).toBe(true);
    });
});

describe('bfcacheVerdict', () => {
    it('is false only when the page itself stopped the cache', () => {
        expect(bfcacheVerdict(true, null)).toBe(true);
        expect(bfcacheVerdict(false, null)).toBeNull();
        expect(
            bfcacheVerdict(false, [{ type: 'SupportPending', reason: 'BroadcastChannel' }])
        ).toBe(false);
        expect(bfcacheVerdict(false, [{ type: 'PageSupportNeeded', reason: 'WebSocket' }])).toBe(
            false
        );
        expect(
            bfcacheVerdict(false, [{ type: 'Circumstantial', reason: 'BackForwardCacheDisabled' }])
        ).toBeNull();
    });
});

describe('runBrowserCheck', () => {
    const run = async (env, puppeteer) => {
        vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.useFakeTimers();
        const pending = runBrowserCheck(env, puppeteer);
        await vi.runAllTimersAsync();
        return pending;
    };

    it('does nothing without the binding', async () => {
        const puppeteer = fakePuppeteer();
        expect(await runBrowserCheck({ METRICS: metrics() }, puppeteer)).toBeNull();
        expect(puppeteer.launch).not.toHaveBeenCalled();
    });

    it('opens each page, goes back to the home page once, and records a point per page', async () => {
        const env = { BROWSER: {}, METRICS: metrics() };
        const puppeteer = fakePuppeteer({ consoleErrors: { '/status/': 2 } });
        await run(env, puppeteer);

        expect(puppeteer.browser.visited).toEqual([
            '/',
            '/posts/newest/',
            'back:/posts/newest/',
            '/status/',
        ]);
        expect(points(env.METRICS)).toEqual([
            { indexes: ['home'], blobs: ['browser', 'ok', 'yes'], doubles: [0, 0, 812, 0.012] },
            { indexes: ['post'], blobs: ['browser', 'ok', 'n/a'], doubles: [0, 0, 812, 0.012] },
            { indexes: ['status'], blobs: ['browser', 'ok', 'n/a'], doubles: [0, 2, 812, 0.012] },
        ]);
        expect(puppeteer.browser.close).toHaveBeenCalledTimes(1);
    });

    it('records a home page that did not come back from the cache, and a page that failed', async () => {
        const env = { BROWSER: {}, METRICS: metrics() };
        await run(env, fakePuppeteer({ restored: false, measures: { '/status/': null } }));
        const [home, , status] = points(env.METRICS);
        expect(home.blobs).toEqual(['browser', 'ok', 'no']);
        expect(status.blobs).toEqual(['browser', 'fail', 'n/a']);
    });

    it('cannot tell when the browser itself has the cache turned off', async () => {
        const env = { BROWSER: {}, METRICS: metrics() };
        const explanations = [
            { type: 'Circumstantial', reason: 'BackForwardCacheDisabledByCommandLine' },
        ];
        await run(env, fakePuppeteer({ restored: false, explanations }));
        expect(points(env.METRICS)[0].blobs).toEqual(['browser', 'ok', 'n/a']);
    });

    it('records nothing and does not throw when no browser can be had', async () => {
        const env = { BROWSER: {}, METRICS: metrics() };
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await run(env, fakePuppeteer({ failLaunch: true }))).toBeNull();
        expect(env.METRICS.writeDataPoint).not.toHaveBeenCalled();
    });
});

describe('the cron', () => {
    it('runs only the browser check on its own schedule', async () => {
        const env = { METRICS: metrics() };
        const fetchSpy = vi.fn(async () => new Response('ok'));
        vi.stubGlobal('fetch', fetchSpy);
        await worker.scheduled({ cron: BROWSER_CHECK_CRON }, env, {});
        // No BROWSER binding here, so nothing is checked; and the probe did not run
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(env.METRICS.writeDataPoint).not.toHaveBeenCalled();
    });

    it('is one of the crons in wrangler.toml, next to the five-minute one', async () => {
        const { readFileSync } = await import('node:fs');
        const toml = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');
        expect(toml).toContain(`crons = ["*/5 * * * *", "${BROWSER_CHECK_CRON}"]`);
        expect(toml).toMatch(/\[browser\]\nbinding = "BROWSER"/);
    });
});
