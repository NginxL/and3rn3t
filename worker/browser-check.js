/**
 * The daily real-browser check (#415): once a day the Worker opens the site in real Chrome
 * (Cloudflare Browser Run, the BROWSER binding) and records what a visitor's browser would see on
 * three pages, the home page, the newest post and /status/:
 *   - Content-Security-Policy and Trusted Types violations (securitypolicyviolation events; the
 *     policy is report-only, so these are what it would block)
 *   - console errors and uncaught exceptions (not failed requests to other origins: isSiteError)
 *   - Largest Contentful Paint and the layout shift total
 *   - for the home page, whether going back to it restores it from the back/forward cache (only
 *     a reason that is the page's doing counts as "no", see bfcacheVerdict)
 *
 * One `browser` data point per page (telemetry.js has the layout); /api/stats reads the latest run
 * and scripts/check-browser.mjs opens an issue when it shows a regression.
 *
 * Cost: three pages, about a minute of browser time a day, well inside the 10 hours a month the
 * Workers Paid plan includes. One browser at a time, closed at the end whatever happens.
 *
 * The check browser must not count as a visitor: the page's own view count POST is answered in
 * the page (see MEASURE) and never reaches the Worker.
 *
 * Workers-compatible: @cloudflare/puppeteer only, imported when the check runs, so a normal
 * request never evaluates it.
 */

import { SITE_ORIGIN, loadPosts } from './site-data.js';
import { log, recordBrowserCheck } from './telemetry.js';

/** The cron in wrangler.toml that runs the check (the other one is the five-minute probe). */
export const BROWSER_CHECK_CRON = '30 6 * * *';

/** How long a page may take to load before it counts as failed. */
const LOAD_TIMEOUT_MS = 20_000;
/** After load, the site starts its idle work (sections, analytics): wait for it to settle. */
const SETTLE_MS = 3000;

/**
 * Runs in every document before the page's own scripts (CDP, so the page's CSP does not apply
 * to it). It collects into window.__browserCheck, which survives a back/forward cache restore,
 * and answers the view counter's POST so a check is not a view.
 */
export const MEASURE = `(() => {
  const check = (window.__browserCheck = { csp: [], lcp: 0, cls: 0, restored: false });
  document.addEventListener('securitypolicyviolation', event => {
    check.csp.push(String(event.effectiveDirective || event.violatedDirective || 'unknown'));
  });
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) check.lcp = entry.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) check.cls += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  addEventListener('pageshow', event => {
    if (event.persisted) check.restored = true;
  });
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input && input.url;
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (method === 'POST' && /\\/views\\?/.test(String(url))) {
      return Promise.resolve(new Response('{"views":0}', { headers: { 'Content-Type': 'application/json' } }));
    }
    return realFetch(input, init);
  };
})();`;

/**
 * The pages to check: the home page, the newest post and the status page. `name` is the fixed
 * label stored with the result (a post's slug changes as posts are added).
 * @param {object} env
 * @returns {Promise<{ name: string, path: string }[]>}
 */
export async function checkPages(env) {
    const pages = [{ name: 'home', path: '/' }];
    try {
        const [newest] = await loadPosts(env);
        if (newest?.slug) pages.push({ name: 'post', path: `/posts/${newest.slug}/` });
    } catch {
        // No post list: check the other two
    }
    pages.push({ name: 'status', path: '/status/' });
    return pages;
}

/**
 * What one page measured, in the shape that is stored. A page that did not load is `ok: false`
 * with nothing else claimed.
 * @param {{ csp?: string[], lcp?: number, cls?: number } | null} measured
 * @param {number} errors - console errors and uncaught exceptions
 * @param {boolean | null} bfcache - null when not tried on this page
 * @returns {{ ok: boolean, csp: number, errors: number, lcpMs: number, cls: number, bfcache: boolean | null }}
 */
export function pageResult(measured, errors, bfcache) {
    if (!measured) return { ok: false, csp: 0, errors, lcpMs: 0, cls: 0, bfcache: null };
    return {
        ok: true,
        csp: Array.isArray(measured.csp) ? measured.csp.length : 0,
        errors,
        lcpMs: Math.round(Number(measured.lcp) || 0),
        cls: Number((Number(measured.cls) || 0).toFixed(3)),
        bfcache,
    };
}

const settle = () => new Promise(resolve => setTimeout(resolve, SETTLE_MS));
const readMeasures = page => page.evaluate(() => globalThis.__browserCheck ?? null);

/**
 * Open each page in one tab, in order, then go back from the newest post to the home page to see
 * whether it comes from the back/forward cache.
 * @param {object} browser - a puppeteer Browser
 * @param {{ name: string, path: string }[]} pages
 * @returns {Promise<Map<string, ReturnType<typeof pageResult>>>}
 */
export async function measurePages(browser, pages) {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(MEASURE);
    let errors = [];
    let elsewhere = [];
    page.on('console', message => {
        if (message.type() !== 'error') return;
        const text = String(message.text?.() ?? '').slice(0, 160);
        (isSiteError(text, message.location?.()?.url) ? errors : elsewhere).push(text);
    });
    page.on('pageerror', err => {
        errors.push(String(err?.message ?? err).slice(0, 160));
    });
    // Why Chrome did not restore a page from the back/forward cache, when it says
    let notRestored;
    const cdp = await page.createCDPSession?.().catch(() => null);
    try {
        await cdp?.send('Page.enable');
        cdp?.on('Page.backForwardCacheNotUsed', event => {
            notRestored = event?.notRestoredExplanations ?? [];
        });
    } catch {
        // No reasons: a page that is not restored then reads as "could not tell"
    }

    const pending = new Map();
    for (const { name, path } of pages) {
        errors = [];
        elsewhere = [];
        let measured = null;
        try {
            const response = await page.goto(`${SITE_ORIGIN}${path}`, {
                waitUntil: 'load',
                timeout: LOAD_TIMEOUT_MS,
            });
            if (response?.ok()) {
                await settle();
                measured = await readMeasures(page);
            }
        } catch (err) {
            log('warn', 'browser_check_page_failed', {
                page: name,
                message: String(err?.message ?? err),
            });
        }
        pending.set(name, { measured, errors, elsewhere });

        // Back from the second page: the first one (home) should come back from the cache
        if (name === pages[1]?.name && measured) {
            const first = pending.get(pages[0].name);
            notRestored = null;
            try {
                await page.goBack({ waitUntil: 'load', timeout: LOAD_TIMEOUT_MS });
                const back = await readMeasures(page);
                first.bfcache = bfcacheVerdict(back?.restored === true, notRestored);
                first.notRestored = notRestored;
            } catch {
                first.bfcache = null;
            }
        }
    }

    const results = new Map();
    for (const [name, entry] of pending) {
        const result = pageResult(entry.measured, entry.errors.length, entry.bfcache ?? null);
        results.set(name, result);
        // The details go to the log only: the data point keeps counts
        log('info', 'browser_check_page', {
            page: name,
            ...result,
            directives: entry.measured?.csp ?? [],
            consoleErrors: entry.errors.slice(0, 5),
            otherOrigins: entry.elsewhere.slice(0, 5),
            notRestored: entry.notRestored ?? undefined,
        });
    }
    return results;
}

/**
 * Whether a console error is the site's: not a request to another origin that failed or was
 * refused (Cloudflare's own analytics endpoint refuses automated Chrome, which says nothing about
 * the site). Chrome attributes some of those to the page, so the address in the text decides.
 * @param {string} text
 * @param {string | undefined} sourceUrl
 */
export function isSiteError(text, sourceUrl) {
    const quoted = /^Access to \w+ at '([^']+)'/.exec(text)?.[1];
    const address = quoted ?? (/^Failed to load resource/.test(text) ? sourceUrl : undefined);
    if (!address) return true;
    try {
        return new URL(address).origin === SITE_ORIGIN;
    } catch {
        return true;
    }
}

/** Explanation types that are the page's doing; the rest are the browser's settings or chance. */
const PAGE_BLOCKERS = new Set(['PageSupportNeeded', 'SupportPending']);

/**
 * Whether the home page came back from the back/forward cache: true, false when the page itself
 * stopped it, or null when the browser could not have used it (Puppeteer and headless Chrome turn
 * it off by default, which says nothing about the site) or did not say why.
 * @param {boolean} restored
 * @param {{ type: string, reason: string }[] | null} explanations
 * @returns {boolean | null}
 */
export function bfcacheVerdict(restored, explanations) {
    if (restored) return true;
    if (!explanations) return null;
    return explanations.some(item => PAGE_BLOCKERS.has(item?.type)) ? false : null;
}

/**
 * Run the check and record it. Never throws: a check that cannot run records nothing and logs
 * why, and the status page then shows the last run's age.
 * @param {{ BROWSER?: object, METRICS?: object }} env
 * @param {{ launch?: (binding: object) => Promise<object> }} [puppeteer] - replaceable in tests
 * @returns {Promise<Map<string, object> | null>}
 */
export async function runBrowserCheck(env, puppeteer) {
    if (!env.BROWSER) return null;
    let browser;
    try {
        const launcher = puppeteer ?? (await import('@cloudflare/puppeteer')).default;
        browser = await launcher.launch(env.BROWSER);
        const results = await measurePages(browser, await checkPages(env));
        for (const [page, result] of results) recordBrowserCheck(env, { page, ...result });
        return results;
    } catch (err) {
        log('warn', 'browser_check_failed', { message: String(err?.message ?? err) });
        return null;
    } finally {
        await browser?.close().catch(() => {});
    }
}
