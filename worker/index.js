/**
 * Cloudflare Worker — and3rn3t portfolio backend
 *
 * Also: /views (engagement.js), /mcp (the MCP server, mcp.js) and the
 * discovery documents under /.well-known/ and /api/openapi.json (discovery.js). The routes
 * under /api are the ROUTES table below; the response helpers they share are in http.js.
 *
 * GET /activity
 *   Returns the most recent meaningful GitHub activity as a small JSON object.
 *   Results are cached at the CF edge for 5 minutes so the GitHub API is never
 *   hit on every visitor page-load.
 *
 * Response schema:
 *   {
 *     "repo":      "and3rn3t/homehub",
 *     "repoName":  "homehub",
 *     "repoUrl":   "https://github.com/and3rn3t/homehub",
 *     "type":      "push",          // push | create | pr | release | star
 *     "message":   "feat: add WebSocket reconnect logic",
 *     "branch":    "main",
 *     "pushedAt":  "2026-06-13T21:49:00Z",
 *     "cached":    true
 *   }
 *
 * Secrets / env vars (set via `wrangler secret put`):
 *   GH_TOKEN — a fine-grained PAT (public repositories, read-only, no extra permissions) that
 *   boosts the GitHub rate limit to 5000/h
 *
 * Workers-compatible: uses only standard fetch + Response; no Node built-ins.
 */

import { pickEvent, buildActivity } from '../modules/utils/activity.js';
import { discoveryResponse } from './discovery.js';
import { handleViewsRequest } from './engagement.js';
import { BROWSER_CHECK_CRON, runBrowserCheck } from './browser-check.js';
import { cacheableJson, guardGet, jsonResponse } from './http.js';
import { handleMcp } from './mcp.js';
import { handleClientError } from './client-error.js';
import { handleCspReport } from './csp-report.js';
import { handlePresenceRequest } from './presence.js';
import { runProbe } from './probe.js';
import { loadStats, refreshStats } from './stats.js';
import { readSnapshot, writeSnapshot } from './snapshot.js';
import { clientKind, log, nameRootSpan, recordRequest, routeLabel } from './telemetry.js';
import { isRangedPath, serveRanged } from './ranges.js';
import { claimsSignature, classifySignature } from './web-bot-auth.js';

const GITHUB_USERNAME = 'and3rn3t';
const CACHE_TTL_SECONDS = 300; // 5 min edge cache
const NEGATIVE_TTL_SECONDS = 60; // remember a failed lookup briefly so GitHub isn't hammered
const ACTIVITY_CACHE_KEY = `https://cache.internal/activity/${GITHUB_USERNAME}`;

// Routes whose requests are not written to portfolio_metrics: a data point would carry the
// visitor's Cloudflare location and a browser/agent guess. Presence keeps nothing about who joined;
// a policy report and a script error are recorded on their own, without either (csp-report.js,
// client-error.js).
const UNRECORDED_ROUTES = new Set(['/presence', '/csp-report', '/client-error']);

// The Durable Object class must be exported from the entry point
export { Presence } from './presence.js';
export { Counter } from './counter.js';

export default {
    async fetch(request, env, ctx) {
        const started = Date.now();
        const { pathname } = new URL(request.url);
        const routeName = routeLabel(pathname);
        nameRootSpan(ctx, request.method, routeName);

        // Any unexpected failure becomes a JSON 500 that still carries CORS headers; a bare
        // runtime 500 has none, and the browser then reports a misleading CORS error.
        let response;
        try {
            response = await route(request, env, ctx);
        } catch (err) {
            console.error('[worker] unhandled error:', err?.stack ?? err);
            response = jsonResponse({ error: 'internal' }, request, 500);
        }

        const ms = Date.now() - started;
        // A presence handshake is not recorded: "N here now" keeps nothing about who joined, and a
        // data point would carry the visitor's Cloudflare location and a browser/agent guess
        // Nor is a post reading: a player asks for many ranges a play, and none is an API call
        if (!UNRECORDED_ROUTES.has(routeName) && !isRangedPath(pathname)) {
            const point = {
                route: routeName,
                method: request.method,
                status: response.status,
                ms,
                colo: request.cf?.colo,
                client: clientKind(request.headers.get('User-Agent')),
            };
            if (claimsSignature(request)) {
                // Almost no request does. Checking one can fetch the agent's key directory, so it
                // happens after the response is on its way and only ever counts: nothing is blocked
                const counted = classifySignature(request).then(({ signature, reason }) => {
                    if (reason) log('info', 'web-bot-auth', { signature, reason });
                    recordRequest(env, { ...point, signature });
                });
                if (ctx?.waitUntil) ctx.waitUntil(counted);
            } else {
                recordRequest(env, point);
            }
        }
        // A WebSocket upgrade (101) cannot be rebuilt, and has no use for a timing header
        if (response.status === 101) return response;
        // Copy first: a response from fetch() has immutable headers, and the MCP reply is a stream
        const timed = new Response(response.body, response);
        timed.headers.append('Server-Timing', `worker;dur=${ms}`);
        return timed;
    },

    // The cron trigger in wrangler.toml, every five minutes: the uptime probe (probe.js), then
    // the snapshots of the two slow routes (snapshot.js). Each step has its own try, so one that
    // fails does not stop the others, and a failed refresh leaves the last good snapshot in place.
    async scheduled(controller, env, _ctx) {
        // The daily real-browser check has its own cron, so it never slows the five-minute one
        if (controller?.cron === BROWSER_CHECK_CRON) {
            await runBrowserCheck(env);
            return;
        }
        await runProbe(env);
        await Promise.allSettled([refreshActivity(env), refreshStats(env)]).then(results => {
            for (const result of results) {
                if (result.status === 'rejected') {
                    console.warn(
                        '[cron] snapshot refresh failed:',
                        result.reason?.message ?? result.reason
                    );
                }
            }
        });
    },
};

/**
 * The Worker answers at the site's own /api (a route on the zone) and at its workers.dev
 * address, where the same paths have no prefix. Both reach the same handlers.
 * @param {string} pathname
 * @returns {string}
 */
export function routePath(pathname) {
    return pathname.startsWith('/api/') ? pathname.slice('/api'.length) : pathname;
}

async function route(request, env, ctx) {
    const url = new URL(request.url);
    const path = routePath(url.pathname);

    // The documents agents use to find the site's API and MCP server
    const discovery = await discoveryResponse(url.pathname, request.method);
    if (discovery) return discovery;

    // The MCP server. Only /mcp: the zone route is andernet.dev/mcp, not under /api.
    if (url.pathname === '/mcp') return serveMcp(request, env, ctx);

    const handler = ROUTES.get(path);
    if (handler) return handler(request, env);
    // A post reading, with the byte ranges Static Assets does not serve (ranges.js)
    if (env.ASSETS && isRangedPath(url.pathname)) return serveRanged(request, env.ASSETS);
    // A path the Worker runs first for (run_worker_first in wrangler.toml) that is not one of its
    // own is the site's file, or its 404 page
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
}

/** The routes under /api (and at the same paths on workers.dev). Each takes (request, env). */
const ROUTES = new Map([
    ['/health', handleHealth],
    ['/edge', handleEdge],
    ['/stats', handleStats],
    ['/activity', handleActivity],
    ['/presence', handlePresenceRequest],
    ['/csp-report', handleCspReport],
    ['/client-error', handleClientError],
    ['/views', handleViewsRequest],
]);

/** The deployed version's tag, else the start of its id, else null (local dev has none). */
function deployedVersion(env) {
    return env.CF_VERSION?.tag || env.CF_VERSION?.id?.slice(0, 8) || null;
}

/** GET /health: the Worker is up, and which version. */
function handleHealth(request, env) {
    return jsonResponse({ ok: true, version: deployedVersion(env) }, request);
}

/** GET /activity: the latest GitHub activity (see loadActivity). */
async function handleActivity(request, env) {
    const refused = guardGet(request);
    if (refused) return refused;

    const result = await loadActivity(env);
    if (!result.ok) return jsonResponse({ error: result.error }, request, result.status);
    return jsonResponse({ ...result.activity, cached: result.cached }, request, 200);
}

/** GET /stats: the numbers behind /status/, cached for five minutes (see stats.js). */
async function handleStats(request, env) {
    const refused = guardGet(request);
    if (refused) return refused;

    const result = await loadStats(env);
    if (!result.ok) return jsonResponse({ error: result.error }, request, result.status);
    const response = jsonResponse({ ...result.stats, cached: result.cached }, request, 200);
    response.headers.set('Cache-Control', 'public, max-age=60');
    return response;
}

/**
 * GET /edge: where this request was served, for the footer's "edge receipt". Nothing is stored,
 * and the answer describes only the caller's own connection, so it is never cached.
 */
function handleEdge(request, env) {
    const refused = guardGet(request);
    if (refused) return refused;

    const response = jsonResponse(
        {
            colo: request.cf?.colo ?? null,
            httpProtocol: request.cf?.httpProtocol ?? null,
            tlsVersion: request.cf?.tlsVersion ?? null,
            version: deployedVersion(env),
        },
        request,
        200
    );
    response.headers.set('Cache-Control', 'no-store');
    return response;
}

/**
 * The latest meaningful GitHub activity: from the edge cache when it has it, else from GitHub.
 * Shared by GET /activity and the MCP tool get_recent_activity.
 * @param {object} env
 * @returns {Promise<{ ok: true, activity: object, cached: boolean } | { ok: false, error: string, status: number }>}
 */
export async function loadActivity(env) {
    // The cron's snapshot first: it is global, where the Cache API below is per location
    const snapshot = await readSnapshot(env, 'activity');
    if (snapshot) return { ok: true, activity: snapshot.value, cached: true };

    // Then this location's cache.
    const cache = caches.default;
    const cacheKey = new Request(ACTIVITY_CACHE_KEY);
    const cached = await cache.match(cacheKey);
    if (cached) {
        const data = await cached.json();
        if (data.__negative) {
            return { ok: false, error: data.__negative.error, status: data.__negative.status };
        }
        return { ok: true, activity: data, cached: true };
    }

    return refreshActivity(env);
}

/**
 * Ask GitHub for the latest activity now, and store the answer (this location's cache and the
 * snapshot). A failure is remembered for a minute and never replaces the snapshot. The cron calls
 * this; so does a request that found no fresh snapshot and no cached answer.
 * @param {object} env
 * @returns {Promise<{ ok: true, activity: object, cached: boolean } | { ok: false, error: string, status: number }>}
 */
export async function refreshActivity(env) {
    const cache = caches.default;
    const cacheKey = new Request(ACTIVITY_CACHE_KEY);

    // Fetch from GitHub.
    const ghHeaders = {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'and3rn3t-portfolio-worker/1.0',
    };
    if (env.GH_TOKEN) {
        ghHeaders['Authorization'] = `Bearer ${env.GH_TOKEN}`;
    }

    let events;
    try {
        // Fetch up to 3 pages (90 events) so portfolio-repo noise doesn't
        // crowd out activity from other repos.
        const pages = [];
        for (let page = 1; page <= 3; page++) {
            const resp = await fetch(
                `https://api.github.com/users/${GITHUB_USERNAME}/events/public?per_page=30&page=${page}`,
                { headers: ghHeaders }
            );
            if (!resp.ok) throw new Error(`GitHub API ${resp.status}`);
            const chunk = await resp.json();
            pages.push(...chunk);
            if (chunk.length < 30) break; // no more pages
        }
        events = pages;
    } catch (err) {
        // The detail stays in the logs; clients only get a generic error.
        console.warn('[activity] GitHub events request failed:', err.message);
        await cacheFailure(cache, cacheKey, 'upstream_error', 502);
        return { ok: false, error: 'upstream_error', status: 502 };
    }

    const event = pickEvent(events);
    if (!event) {
        await cacheFailure(cache, cacheKey, 'no_activity', 404);
        return { ok: false, error: 'no_activity', status: 404 };
    }
    await hydrateEvent(event, ghHeaders);
    const activity = buildActivity(event, event.repo?.name ?? '');

    // Store in CF cache (honour CF Cache rules: only GET, 200 responses).
    await cache.put(cacheKey, cacheableJson(activity, CACHE_TTL_SECONDS));
    await writeSnapshot(env, 'activity', activity);

    return { ok: true, activity, cached: false };
}

/**
 * Remember a failed lookup for a minute. Cached as a 200 (the Cache API only stores
 * successful responses) with a marker the cache-hit path above turns back into the error.
 */
async function cacheFailure(cache, cacheKey, error, status) {
    await cache.put(
        cacheKey,
        cacheableJson({ __negative: { error, status } }, NEGATIVE_TTL_SECONDS)
    );
}

/**
 * GitHub's events API no longer includes commit lists in PushEvent payloads or
 * titles in PullRequestEvent payloads. Fill them back in with one API call when
 * absent. Mutates `event`; failures leave it untouched (buildActivity falls back)
 * and are logged, so a message that stays null can be traced with `wrangler tail`.
 */
export async function hydrateEvent(event, headers) {
    const payload = event.payload;
    if (!payload) return;
    const repo = event.repo?.name;
    try {
        if (event.type === 'PushEvent' && !payload.commits?.length && payload.head) {
            const resp = await fetch(
                `https://api.github.com/repos/${repo}/commits/${payload.head}`,
                { headers }
            );
            if (!resp.ok) {
                console.warn(`[activity] commit lookup failed: HTTP ${resp.status} (${repo})`);
                return;
            }
            const commit = await resp.json();
            payload.commits = [{ sha: commit.sha, message: commit.commit?.message ?? '' }];
        } else if (
            event.type === 'PullRequestEvent' &&
            payload.pull_request?.url &&
            !payload.pull_request.title
        ) {
            const resp = await fetch(payload.pull_request.url, { headers });
            if (!resp.ok) {
                console.warn(`[activity] PR lookup failed: HTTP ${resp.status} (${repo})`);
                return;
            }
            const pr = await resp.json();
            payload.pull_request.title = pr.title;
        }
    } catch (err) {
        // Best effort — keep the generic fallback text, but leave a trace.
        console.warn(`[activity] hydration threw (${repo}):`, err?.message ?? err);
    }
}

/**
 * MCP requests, limited per client address first: the tools fetch site data and GitHub, so an
 * unthrottled endpoint would be a free way to make this Worker do work. The limiter is the
 * Workers Rate Limiting binding (approximate and per location, which is enough here); without
 * the binding (local dev, tests) requests pass.
 */
async function serveMcp(request, env, ctx) {
    if (env.MCP_LIMITER) {
        const key = `mcp:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
        const { success } = await env.MCP_LIMITER.limit({ key });
        if (!success) {
            const limited = jsonResponse({ error: 'rate_limited' }, request, 429);
            limited.headers.set('Retry-After', '60');
            return limited;
        }
    }
    return handleMcp(request, env, ctx, {
        getActivity: () => loadActivity(env),
        getStats: () => loadStats(env),
    });
}
