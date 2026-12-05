/**
 * Cloudflare Worker — the view counter
 *
 *   COUNTER  — the Durable Object that counts page views (counter.js), where the count lives
 *   VIEWS_KV — the cron's `snapshot:*` keys (snapshot.js), the view count as it was before
 *              COUNTER (it seeds the counter, then mirrors every 10th count), and the local-dev
 *              fallback (key = page slug, value = number string)
 *
 * Endpoints:
 *   GET  /views?page=<slug>  → { page, views }   (slug must be in KNOWN_PAGES)
 *   POST /views?page=<slug>  → increments count, returns { page, views }
 *
 * (The guestbook that also lived here was retired on 2026-12-04: nobody had signed it.)
 */

import { jsonResponse, methodNotAllowed, preflight } from './http.js';

// Only these pages are counted. The slug is never used to create a KV key from user input.
const KNOWN_PAGES = new Set(['home']);

// ── Views ──────────────────────────────────────────────────────────────────

export async function handleViewsRequest(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
        return preflight(request);
    }

    const page = url.searchParams.get('page') ?? 'home';
    if (!KNOWN_PAGES.has(page)) {
        return jsonResponse({ error: 'unknown_page' }, request, 400);
    }

    if (request.method !== 'POST' && request.method !== 'GET') {
        return methodNotAllowed(request, 'GET, POST, OPTIONS');
    }

    // The Durable Object counts atomically. Without its binding (local dev) the old KV path
    // is used: it can lose a count under overlap, which does not matter on one machine.
    if (env.COUNTER) {
        try {
            const counter = env.COUNTER.get(env.COUNTER.idFromName('views'));
            const views =
                request.method === 'POST'
                    ? await counter.increment(page)
                    : await counter.read(page);
            return jsonResponse({ page, views }, request, 200);
        } catch (err) {
            console.warn('[views] counter unavailable:', err?.message ?? err);
            return jsonResponse({ error: 'counter_unavailable' }, request, 503);
        }
    }

    if (!env.VIEWS_KV) {
        return jsonResponse({ error: 'kv_unavailable' }, request, 503);
    }
    const stored = Number.parseInt((await env.VIEWS_KV.get(page)) ?? '0', 10) || 0;
    if (request.method === 'GET') return jsonResponse({ page, views: stored }, request, 200);
    await env.VIEWS_KV.put(page, String(stored + 1));
    return jsonResponse({ page, views: stored + 1 }, request, 200);
}
