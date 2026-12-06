/**
 * Worker routing tests — exercises worker/index.js without deploying.
 *
 * engagement.js is mocked to avoid its KV and network calls.
 */
import { test, expect, vi } from 'vitest';

vi.mock('../../worker/engagement.js', () => ({
    handleViewsRequest: vi.fn().mockResolvedValue(new Response('{}', { status: 200 })),
    jsonResponse: (body, _req, status) => new Response(JSON.stringify(body), { status }),
    corsHeaders: () => ({ 'Access-Control-Allow-Origin': '*' }),
}));

const { default: worker, routePath } = await import('../../worker/index.js');
const engagement = await import('../../worker/engagement.js');
const env = {};

function req(method, path) {
    return new Request(`https://w.dev${path}`, { method });
}

// ── /health ───────────────────────────────────────────────────────────────────

test('GET /health returns 200 with ok:true', async () => {
    const res = await worker.fetch(req('GET', '/health'), env);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
});

// ── Unknown routes ────────────────────────────────────────────────────────────

test('GET /unknown returns 404', async () => {
    const res = await worker.fetch(req('GET', '/unknown'), env);
    expect(res.status).toBe(404);
});

// ── /api prefix (the Worker's route on andernet.dev) ─────────────────────────

test('GET /api/health reaches the health check', async () => {
    const res = await worker.fetch(req('GET', '/api/health'), env);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
});

test.each([['/api/views?page=home', 'handleViewsRequest']])(
    'GET %s reaches the same handler as the bare path',
    async (path, handler) => {
        engagement[handler].mockClear();
        const res = await worker.fetch(req('GET', path), env);
        expect(res.status).toBe(200);
        expect(engagement[handler]).toHaveBeenCalledOnce();
    }
);

// Only "/api/" is a prefix: these are not the Worker's routes, so they must stay 404
test.each(['/api', '/api/', '/apiviews', '/api/api/views', '/api/unknown', '/x/api/views'])(
    'GET %s is a 404',
    async path => {
        const res = await worker.fetch(req('GET', path), env);
        expect(res.status).toBe(404);
    }
);

// ── /og (removed: the OG image is a static file now) ──────────────────────────

test.each(['/og', '/og?project=health'])('GET %s is gone (404)', async path => {
    const res = await worker.fetch(req('GET', path), env);
    expect(res.status).toBe(404);
});

// ── /views ────────────────────────────────────────────────────────────────────

test('GET /views delegates to handleViewsRequest', async () => {
    const res = await worker.fetch(req('GET', '/views?page=home'), env);
    expect(res.status).toBe(200);
});

// ── /activity — non-GET ───────────────────────────────────────────────────────

test('POST /activity returns 405', async () => {
    const res = await worker.fetch(req('POST', '/activity'), env);
    expect(res.status).toBe(405);
});

// ── /activity CORS preflight ──────────────────────────────────────────────────

test('OPTIONS /activity returns 200 with CORS headers', async () => {
    const res = await worker.fetch(req('OPTIONS', '/activity'), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeDefined();
});

// ── Unexpected failures ───────────────────────────────────────────────────────

test('an exception in a handler becomes a JSON 500, not a bare runtime error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    engagement.handleViewsRequest.mockRejectedValueOnce(new Error('KV exploded'));

    const res = await worker.fetch(req('POST', '/views?page=home'), env);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal' }); // no message or stack leaks out
    expect(error).toHaveBeenCalled(); // but it is logged
    error.mockRestore();
});

test('the worker keeps serving after a handler failure', async () => {
    const res = await worker.fetch(req('GET', '/health'), env);
    expect(res.status).toBe(200);
});

test.each([
    ['/api/views', '/views'],
    ['/views', '/views'],
    ['/api/', '/'],
    ['/api', '/api'],
    ['/apiviews', '/apiviews'],
])('routePath(%s) is %s', (input, expected) => {
    expect(routePath(input)).toBe(expected);
});

// ── /audio/* (the post readings, worker/ranges.js) ────────────────────────────

test('a post reading is served from ASSETS with byte ranges', async () => {
    const ASSETS = {
        fetch: vi.fn(async () => new Response(new Uint8Array(50), { status: 200 })),
    };
    const res = await worker.fetch(
        new Request('https://andernet.dev/audio/posts/a.mp3', { headers: { Range: 'bytes=0-9' } }),
        { ASSETS }
    );
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 0-9/50');
});
