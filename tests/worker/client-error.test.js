/**
 * POST /client-error: a script error from one of the site's pages, kept as four values from fixed
 * lists or strict patterns, and nothing a hostile sender can use. The metrics binding is a spy.
 */
import { describe, expect, it, vi } from 'vitest';
import worker from '../../worker/index.js';
import {
    errorName,
    handleClientError,
    lineNumber,
    pagePath,
    parseClientError,
    scriptPath,
} from '../../worker/client-error.js';

const report = (overrides = {}) =>
    JSON.stringify({
        kind: 'error',
        name: 'TypeError',
        file: '/modules/status-page.js',
        line: 212,
        page: '/status/',
        ...overrides,
    });

const post = (body, headers = {}) =>
    new Request('https://andernet.dev/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', ...headers },
        body,
    });

const metrics = () => ({ writeDataPoint: vi.fn() });

describe('the fields', () => {
    it('keeps a known error class and calls anything else "other"', () => {
        expect(errorName('TypeError')).toBe('TypeError');
        expect(errorName('NonError')).toBe('NonError');
        expect(errorName('MyCustomError')).toBe('other');
        expect(errorName('<script>')).toBe('other');
        expect(errorName(42)).toBe('other');
    });

    it("keeps only the site's own scripts, by path", () => {
        expect(scriptPath('/main.js')).toBe('/main.js');
        expect(scriptPath('/sw.js')).toBe('/sw.js');
        expect(scriptPath('/modules/utils/html.js')).toBe('/modules/utils/html.js');
        for (const other of [
            'https://evil.example/x.js',
            'chrome-extension://abc/content.js',
            '/modules/../secret.js',
            '/modules/x.js?token=1',
            '/vendor/lib.js',
            '',
            null,
        ]) {
            expect(scriptPath(other), String(other)).toBe('unknown');
        }
    });

    it('keeps a page path without its query or fragment', () => {
        expect(pagePath('/posts/how-this-site-works/?utm=x#top')).toBe(
            '/posts/how-this-site-works/'
        );
        expect(pagePath('/')).toBe('/');
        expect(pagePath('https://andernet.dev/')).toBe('other');
        expect(pagePath('/<b>')).toBe('other');
        expect(pagePath(`/${'a'.repeat(200)}`)).toBe('other');
    });

    it('keeps a sensible line number, else 0', () => {
        expect(lineNumber(212)).toBe(212);
        for (const bad of [0, -1, 1.5, 'x', 1e9, null]) expect(lineNumber(bad)).toBe(0);
    });

    it('needs a kind it knows, and ignores fields it does not', () => {
        expect(parseClientError(report({ kind: 'warning' }))).toBeNull();
        expect(parseClientError('not json')).toBeNull();
        expect(parseClientError(report({ message: 'secret page text', stack: 'at x' }))).toEqual({
            name: 'TypeError',
            kind: 'error',
            file: '/modules/status-page.js',
            line: 212,
            page: '/status/',
        });
    });
});

describe('the handler', () => {
    it('records one data point with the four values and never the message', async () => {
        const env = { METRICS: metrics() };
        const response = await handleClientError(post(report({ message: 'x is undefined' })), env);
        expect(response.status).toBe(204);
        expect(env.METRICS.writeDataPoint).toHaveBeenCalledWith({
            indexes: ['TypeError'],
            blobs: ['client-error', 'error', '/modules/status-page.js', '/status/'],
            doubles: [1, 212],
        });
        expect(JSON.stringify(env.METRICS.writeDataPoint.mock.calls)).not.toContain('undefined');
    });

    it('answers 204 to anything, and records nothing it cannot read', async () => {
        const env = { METRICS: metrics() };
        for (const body of ['', 'not json', '[]', report({ kind: 'nope' })]) {
            expect((await handleClientError(post(body), env)).status).toBe(204);
        }
        expect(env.METRICS.writeDataPoint).not.toHaveBeenCalled();
    });

    it('ignores a body over the cap', async () => {
        const env = { METRICS: metrics() };
        const big = report({ padding: 'x'.repeat(4000) });
        expect((await handleClientError(post(big), env)).status).toBe(204);
        expect(env.METRICS.writeDataPoint).not.toHaveBeenCalled();
    });

    it('stops recording once an address is over the limit', async () => {
        const env = {
            METRICS: metrics(),
            CSP_LIMITER: { limit: vi.fn(async () => ({ success: false })) },
        };
        const response = await handleClientError(
            post(report(), { 'CF-Connecting-IP': '203.0.113.9' }),
            env
        );
        expect(response.status).toBe(204);
        expect(env.CSP_LIMITER.limit).toHaveBeenCalledWith({ key: 'client-error:203.0.113.9' });
        expect(env.METRICS.writeDataPoint).not.toHaveBeenCalled();
    });

    it('takes POST only', async () => {
        const response = await handleClientError(
            new Request('https://andernet.dev/api/client-error'),
            {}
        );
        expect(response.status).toBe(405);
    });

    it('is routed at /api/client-error, and the request itself is not written as a request point', async () => {
        const env = { METRICS: metrics() };
        const response = await worker.fetch(post(report()), env, { waitUntil() {} });
        expect(response.status).toBe(204);
        const blobs = env.METRICS.writeDataPoint.mock.calls.map(([point]) => point.blobs[0]);
        expect(blobs).toEqual(['client-error']);
    });
});
