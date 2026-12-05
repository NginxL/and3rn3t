// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const ORIGIN = 'https://andernet.dev';
const source = readFileSync(join(import.meta.dirname, '..', '..', 'sw.js'), 'utf8');

/**
 * Run the real sw.js in a sandbox. `cached` is what the caches hold for a page, `fetchImpl` is the
 * network. Returns the listeners, the fakes, and the navigation preload switch.
 */
function loadServiceWorker({ cached, fetchImpl = async () => new Response('network') } = {}) {
    const listeners = {};
    const cache = {
        add: vi.fn(async () => {}),
        match: vi.fn(async () => cached),
        put: vi.fn(async () => {}),
    };
    const navigationPreload = { enable: vi.fn(async () => {}) };
    const fetchMock = vi.fn(fetchImpl);
    const self = {
        location: { origin: ORIGIN },
        registration: { navigationPreload },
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
        setTimeout,
        console,
        URL,
        Response,
        Headers,
    });
    return { listeners, cache, fetchMock, navigationPreload };
}

/** A navigation to `path`; resolves to the response the worker gave. */
function navigate(listeners, path = '/', { preloadResponse } = {}) {
    let response;
    const waited = [];
    listeners.fetch({
        request: {
            method: 'GET',
            url: `${ORIGIN}${path}`,
            mode: 'navigate',
            headers: new Headers(),
        },
        preloadResponse: Promise.resolve(preloadResponse),
        respondWith: promise => {
            response = promise;
        },
        waitUntil: promise => waited.push(promise),
    });
    return { response, waited };
}

describe('service worker navigations', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('turns navigation preload on when it activates', async () => {
        const { listeners, navigationPreload } = loadServiceWorker();
        let activated;
        listeners.activate({ waitUntil: promise => (activated = promise) });
        await activated;
        expect(navigationPreload.enable).toHaveBeenCalledOnce();
    });

    it('uses the preloaded response instead of fetching again, and caches it', async () => {
        const { listeners, fetchMock, cache } = loadServiceWorker();
        const { response, waited } = navigate(listeners, '/', {
            preloadResponse: new Response('preloaded'),
        });
        expect(await (await response).text()).toBe('preloaded');
        await Promise.all(waited);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(cache.put).toHaveBeenCalledOnce();
    });

    it('fetches when there is no preloaded response', async () => {
        const { listeners, fetchMock } = loadServiceWorker();
        const { response } = navigate(listeners);
        expect(await (await response).text()).toBe('network');
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('shows the cached page when the network is slow, and still updates the cache', async () => {
        let answer;
        const { listeners, cache } = loadServiceWorker({
            cached: new Response('cached'),
            fetchImpl: () => new Promise(resolve => (answer = resolve)),
        });
        const { response, waited } = navigate(listeners);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await (await response).text()).toBe('cached');

        answer(new Response('late'));
        await vi.advanceTimersByTimeAsync(0);
        await Promise.all(waited);
        expect(cache.put).toHaveBeenCalledOnce();
    });

    it('waits for a slow network when nothing is cached', async () => {
        let answer;
        const { listeners } = loadServiceWorker({
            fetchImpl: () => new Promise(resolve => (answer = resolve)),
        });
        const { response } = navigate(listeners);
        await vi.advanceTimersByTimeAsync(10_000);
        answer(new Response('slow but fresh'));
        expect(await (await response).text()).toBe('slow but fresh');
    });

    it('prefers a fast network over the cached copy', async () => {
        const { listeners } = loadServiceWorker({ cached: new Response('cached') });
        const { response } = navigate(listeners);
        expect(await (await response).text()).toBe('network');
    });

    it('shows the cached page at once when the network fails', async () => {
        const { listeners } = loadServiceWorker({
            cached: new Response('cached'),
            fetchImpl: async () => {
                throw new TypeError('Failed to fetch');
            },
        });
        const { response } = navigate(listeners);
        expect(await (await response).text()).toBe('cached');
    });

    it('falls back to the offline answer with no network and no copy', async () => {
        const { listeners } = loadServiceWorker({
            fetchImpl: async () => {
                throw new TypeError('Failed to fetch');
            },
        });
        const { response } = navigate(listeners);
        expect((await response).status).toBe(503);
    });
});
