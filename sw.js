// Service Worker for Matthew Anderson's Portfolio
// BUILD_ID is stamped by pages.yml at deploy time with a hash of the shipped code and
// assets (not the commit SHA), so a deploy that changes only data (github-data.json,
// og/, posts/) keeps the same worker and caches, while any code change gets new caches
// and a byte-different worker.
const BUILD_ID = '__BUILD_SHA__';

const CACHE_NAME = `portfolio-${BUILD_ID}`;
const RUNTIME_CACHE = `portfolio-runtime-${BUILD_ID}`;

// How long a page waits for the network when a copy is already cached. On a weak signal the fetch
// can hang for tens of seconds; past this the cached page is shown and the cache still updates.
const NAVIGATION_TIMEOUT_MS = 3000;

// Assets to cache immediately on install. Pages by their clean address: Workers Static Assets
// redirects /offline.html to /offline (and /index.html to /), and a navigation cannot be answered
// with a redirected response, so a cached redirect would break the offline page. GitHub Pages
// serves both forms.
const PRECACHE_ASSETS = [
    '/',
    '/styles/core.css',
    '/styles/home.css',
    '/fonts/jetbrains-mono-500.woff2',
    '/main.js',
    '/modules/debug.js',
    '/modules/capabilities.js',
    '/modules/utils/icon.js',
    '/modules/error-handler.js',
    '/modules/theme.js',
    '/modules/navigation.js',
    '/fonts/inter-variable.woff2',
    '/icons/sprite.svg',
    '/projects-data.json',
    '/manifest.json',
    '/offline',
];

// Install event - cache critical assets
self.addEventListener('install', event => {
    event.waitUntil(
        caches
            .open(CACHE_NAME)
            .then(cache => {
                // Cache individually so one missing asset doesn't abort the whole install
                return Promise.allSettled(
                    PRECACHE_ASSETS.map(asset =>
                        cache.add(asset).catch(error => {
                            console.warn('[Service Worker] Failed to precache:', asset, error);
                        })
                    )
                );
            })
            .then(() => self.skipWaiting())
            .catch(error => {
                console.error('[Service Worker] Precaching failed:', error);
            })
    );
});

// Activate event - clean up old caches
self.addEventListener('activate', event => {
    event.waitUntil(
        caches
            .keys()
            .then(cacheNames => {
                return Promise.all(
                    cacheNames
                        .filter(cacheName => {
                            // Delete old caches
                            return (
                                cacheName.startsWith('portfolio-') &&
                                cacheName !== CACHE_NAME &&
                                cacheName !== RUNTIME_CACHE
                            );
                        })
                        .map(cacheName => {
                            return caches.delete(cacheName);
                        })
                );
            })
            // The page request starts while the worker boots, not after (navigationStrategy uses it)
            .then(() => self.registration?.navigationPreload?.enable())
            .catch(() => {})
            .then(() => self.clients.claim())
    );
});

// Fetch event - implement caching strategies
self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);

    // Skip non-GET requests
    if (request.method !== 'GET') {
        return;
    }

    // Skip chrome-extension and other non-http(s) requests
    if (!url.protocol.startsWith('http')) {
        return;
    }

    // Only handle this site's own files. Cross-origin requests go straight to the
    // network: the Worker's workers.dev answers must not be shown stale. This also covers
    // analytics beacons and api.github.com.
    if (url.origin !== self.location.origin) {
        return;
    }

    // The Worker's API and the agent-discovery documents it serves on this origin: live data,
    // so never from a cache (without this they would fall through to stale-while-revalidate)
    if (isWorkerPath(url)) {
        return;
    }

    // Post readings (#456): audio plays through range requests, whose 206 answers cache.put
    // refuses, and a reading is megabytes nobody asked to keep offline
    if (url.pathname.startsWith('/audio/')) {
        return;
    }

    // A request for the Markdown version of a page (the agent view on /lab/) has the page's own URL.
    // Cached by URL, it would later be served as that page's HTML, so it is never cached
    if (wantsMarkdown(request)) {
        return;
    }

    // Pages: the network first (through navigation preload), the cached copy if it is slow or down
    if (request.mode === 'navigate') {
        event.respondWith(navigationStrategy(event, RUNTIME_CACHE));
        return;
    }

    // Our own data files change without a code deploy - always try the network
    if (isFreshContent(url)) {
        event.respondWith(networkFirstStrategy(request, RUNTIME_CACHE));
        return;
    }

    // Code: serve instantly from cache, refresh in the background
    if (isCode(url)) {
        event.respondWith(staleWhileRevalidateStrategy(request, CACHE_NAME));
        return;
    }

    // Immutable-ish binaries (fonts, images, wasm) - Cache First strategy
    if (isStaticAsset(url)) {
        event.respondWith(cacheFirstStrategy(request, CACHE_NAME));
        return;
    }

    // Default - Stale While Revalidate strategy
    event.respondWith(staleWhileRevalidateStrategy(request, RUNTIME_CACHE));
});

// Cloudflare serves any page as Markdown to `Accept: text/markdown`, at the same URL as the HTML
function wantsMarkdown(request) {
    return (request.headers?.get('accept') ?? '').includes('text/markdown');
}

// Paths the Cloudflare Worker serves on andernet.dev (see the routes in wrangler.toml)
function isWorkerPath(url) {
    return (
        url.pathname.startsWith('/api/') ||
        url.pathname === '/mcp' ||
        url.pathname.startsWith('/.well-known/')
    );
}

// JSON data (github-data.json, posts-data.json, ...) must stay fresh; pages are handled above
function isFreshContent(url) {
    return url.pathname.endsWith('.json');
}

function isCode(url) {
    return url.pathname.endsWith('.js') || url.pathname.endsWith('.css');
}

// Check if request is for a static asset
function isStaticAsset(url) {
    const staticExtensions = ['.wasm', '.png', '.jpg', '.jpeg', '.svg', '.woff', '.woff2'];
    return staticExtensions.some(ext => url.pathname.endsWith(ext));
}

// Cache First Strategy - Fast, good for static assets
async function cacheFirstStrategy(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cachedResponse = await cache.match(request);

    if (cachedResponse) {
        return cachedResponse;
    }

    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        console.error('[Service Worker] Fetch failed:', error);
        return getOfflineFallback(request);
    }
}

// Network First Strategy - Fresh data, good for APIs
async function networkFirstStrategy(request, cacheName) {
    const cache = await caches.open(cacheName);

    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (_error) {
        // Fall back to this cache, then to anything precached at install
        const cachedResponse = (await cache.match(request)) || (await caches.match(request));

        if (cachedResponse) {
            return cachedResponse;
        }

        return getOfflineFallback(request);
    }
}

// Pages: the preloaded response (or a fetch), stored for later. With a cached copy, the network
// gets NAVIGATION_TIMEOUT_MS before the copy is shown; the cache still updates in the background.
async function navigationStrategy(event, cacheName) {
    const { request } = event;
    const cache = await caches.open(cacheName);
    const cachedResponse = (await cache.match(request)) || (await caches.match(request));

    const fromNetwork = (async () => {
        const networkResponse = (await event.preloadResponse) || (await fetch(request));
        if (networkResponse.ok) {
            event.waitUntil(cache.put(request, networkResponse.clone()));
        }
        return networkResponse;
    })();

    if (!cachedResponse) {
        try {
            return await fromNetwork;
        } catch (_error) {
            return getOfflineFallback(request);
        }
    }

    // The update keeps going after the cached copy has been shown
    event.waitUntil(fromNetwork.catch(() => {}));
    const slow = new Promise(resolve =>
        setTimeout(() => resolve(cachedResponse), NAVIGATION_TIMEOUT_MS)
    );
    try {
        return await Promise.race([fromNetwork, slow]);
    } catch (_error) {
        return cachedResponse;
    }
}

// Stale While Revalidate Strategy - Balance of speed and freshness
async function staleWhileRevalidateStrategy(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cachedResponse = await cache.match(request);

    const fetchPromise = fetch(request)
        .then(networkResponse => {
            if (networkResponse && networkResponse.ok) {
                cache.put(request, networkResponse.clone());
            }
            return networkResponse;
        })
        .catch(() => {
            return null; // Return null instead of undefined
        });

    // Return cached response immediately if available
    if (cachedResponse) {
        // Update cache in background
        fetchPromise.catch(() => {}); // Silently fail background update
        return cachedResponse;
    }

    // Wait for network response or return fallback
    const networkResponse = await fetchPromise;
    return networkResponse || getOfflineFallback(request);
}

// Get offline fallback page
async function getOfflineFallback(request) {
    const cache = await caches.open(CACHE_NAME);

    // Return offline page for navigation requests
    if (request.mode === 'navigate') {
        const offlinePage = await cache.match('/offline');
        if (offlinePage) {
            return offlinePage;
        }
    }

    // Return a basic offline response
    return new Response('Offline - Content not available', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: new Headers({
            'Content-Type': 'text/plain',
        }),
    });
}
