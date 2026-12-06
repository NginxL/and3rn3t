// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://andernet.dev';
const source = readFileSync(fileURLToPath(new URL('../../sw.js', import.meta.url)), 'utf8');

/** Run the real sw.js in a sandbox and return its registered event listeners. */
function loadServiceWorker() {
    const listeners = {};
    const cache = {
        add: vi.fn(async () => {}),
        match: vi.fn(async () => undefined),
        put: vi.fn(async () => {}),
    };
    const fetchMock = vi.fn(async () => new Response('network'));
    const self = {
        location: { origin: ORIGIN },
        addEventListener: (type, listener) => {
            listeners[type] = listener;
        },
        skipWaiting: vi.fn(),
        clients: { claim: vi.fn() },
    };
    runInNewContext(source, {
        self,
        caches: {
            open: async () => cache,
            match: async () => undefined,
            keys: async () => [],
            delete: async () => true,
        },
        fetch: fetchMock,
        console,
        URL,
        Response,
        Headers,
    });
    return { listeners, fetchMock };
}

/** Dispatch a fetch event; report whether the worker took over the request. */
async function dispatch(listeners, url, { method = 'GET', mode = 'cors', headers = {} } = {}) {
    let response;
    const event = {
        request: { method, url, mode, headers: new Headers(headers) },
        respondWith: promise => {
            response = promise;
        },
        waitUntil: () => {},
    };
    listeners.fetch(event);
    if (response) await response;
    return { handled: Boolean(response) };
}

describe('service worker routing', () => {
    it.each([
        ['the Worker activity feed', 'https://and3rn3t-portfolio.andernet.workers.dev/activity'],
        ['the GitHub API', 'https://api.github.com/users/and3rn3t'],
        ['the analytics beacon', 'https://static.cloudflareinsights.com/beacon.min.js'],
        ['a third-party image', 'https://ghchart.rshah.org/16a34a/and3rn3t'],
    ])('leaves cross-origin requests to the network: %s', async (_label, url) => {
        const { listeners, fetchMock } = loadServiceWorker();
        const { handled } = await dispatch(listeners, url);
        expect(handled).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
        ['code', `${ORIGIN}/modules/ui.js`],
        ['styles', `${ORIGIN}/styles.css`],
        ['data', `${ORIGIN}/github-data.json`],
        ['a font', `${ORIGIN}/fonts/inter-variable.woff2`],
    ])('still handles same-origin %s', async (_label, url) => {
        const { listeners } = loadServiceWorker();
        const { handled } = await dispatch(listeners, url);
        expect(handled).toBe(true);
    });

    it('still handles same-origin navigations', async () => {
        const { listeners } = loadServiceWorker();
        const { handled } = await dispatch(listeners, `${ORIGIN}/`, { mode: 'navigate' });
        expect(handled).toBe(true);
    });

    // The Worker answers on this origin now: its data is live, and a JSON path would otherwise
    // hit the network-first or stale-while-revalidate handlers and could be served stale
    it.each([
        ['the views API', `${ORIGIN}/api/views?page=home`],
        ['the OpenAPI document', `${ORIGIN}/api/openapi.json`],
        ['the MCP endpoint', `${ORIGIN}/mcp`],
        ['an agent-discovery document', `${ORIGIN}/.well-known/api-catalog`],
        ['the MCP server card', `${ORIGIN}/.well-known/mcp/server-card.json`],
    ])('leaves the Worker paths to the network: %s', async (_label, url) => {
        const { listeners, fetchMock } = loadServiceWorker();
        const { handled } = await dispatch(listeners, url);
        expect(handled).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('leaves the post readings to the network', async () => {
        const { listeners, fetchMock } = loadServiceWorker();
        const { handled } = await dispatch(listeners, `${ORIGIN}/audio/posts/a-post.mp3`, {
            headers: { Range: 'bytes=0-' },
        });
        expect(handled).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    // The agent view fetches a page's own URL with `Accept: text/markdown`; cached by URL it would
    // come back later as that page's HTML
    it.each([
        ['a page', `${ORIGIN}/posts/a-post/`],
        ['the home page', `${ORIGIN}/`],
    ])('never caches the Markdown version of %s', async (_label, url) => {
        const { listeners, fetchMock } = loadServiceWorker();
        const { handled } = await dispatch(listeners, url, {
            headers: { Accept: 'text/markdown, text/html;q=0.1' },
        });
        expect(handled).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('still handles a page asked for as HTML', async () => {
        const { listeners } = loadServiceWorker();
        const { handled } = await dispatch(listeners, `${ORIGIN}/posts/a-post/`, {
            headers: { Accept: 'text/html,application/xhtml+xml' },
        });
        expect(handled).toBe(true);
    });

    it.each([
        ['a page that merely starts with /api', `${ORIGIN}/apiary/`],
        ['a page under /mcp-notes', `${ORIGIN}/mcp-notes/`],
    ])('still handles %s', async (_label, url) => {
        const { listeners } = loadServiceWorker();
        const { handled } = await dispatch(listeners, url);
        expect(handled).toBe(true);
    });

    it('ignores non-GET requests', async () => {
        const { listeners } = loadServiceWorker();
        const { handled } = await dispatch(listeners, `${ORIGIN}/modules/ui.js`, {
            method: 'POST',
        });
        expect(handled).toBe(false);
    });
});

describe('the precached pages', () => {
    // Workers Static Assets (#414) redirects /offline.html to /offline and /index.html to /. A
    // navigation cannot be answered with a cached redirect, so the offline page would fail.
    const precache = source.match(/const PRECACHE_ASSETS = \[([\s\S]*?)\];/)[1];

    it('are listed by their clean address, never as .html', () => {
        expect(precache).toContain("'/offline'");
        expect(precache).not.toMatch(/\.html'/);
    });

    it('answer offline navigations with /offline', () => {
        expect(source).toContain("cache.match('/offline')");
        expect(source).not.toContain("cache.match('/offline.html')");
    });
});
