/**
 * Byte ranges for the post readings (worker/ranges.js, #456): Static Assets ignores Range, and
 * Safari plays no audio without it, so the Worker answers one range itself.
 */
import { describe, expect, it, vi } from 'vitest';

import { isRangedPath, parseRange, serveRanged } from '../../worker/ranges.js';

const FILE = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));
const assets = (status = 200) => ({
    fetch: vi.fn(
        async () =>
            new Response(status === 200 ? FILE : 'missing', {
                status,
                headers: {
                    'Content-Type': status === 200 ? 'audio/mpeg' : 'text/html',
                    ETag: '"e"',
                },
            })
    ),
});
const get = (headers = {}, method = 'GET') =>
    new Request('https://andernet.dev/audio/posts/a.mp3', { method, headers });

describe('parseRange', () => {
    it.each([
        ['bytes=0-9', { start: 0, end: 9 }],
        ['bytes=90-', { start: 90, end: 99 }],
        ['bytes=-10', { start: 90, end: 99 }],
        ['bytes=-500', { start: 0, end: 99 }],
        ['bytes=50-500', { start: 50, end: 99 }],
    ])('%s', (header, expected) => expect(parseRange(header, 100)).toEqual(expected));

    it.each(['bytes=100-', 'bytes=9-0', 'bytes=-0', 'bytes=-'])('%s is unsatisfiable', header =>
        expect(parseRange(header, 100)).toBe('unsatisfiable')
    );

    it.each([null, 'bytes=0-1,5-6', 'items=0-1', 'bytes=a-b'])('%s is the whole file', header =>
        expect(parseRange(header, 100)).toBeNull()
    );
});

describe('serveRanged', () => {
    it('answers one range as 206 with the bytes asked for', async () => {
        const store = assets();
        const response = await serveRanged(get({ Range: 'bytes=10-19' }), store);
        expect(response.status).toBe(206);
        expect(response.headers.get('Content-Range')).toBe('bytes 10-19/100');
        expect(response.headers.get('Content-Length')).toBe('10');
        expect(response.headers.get('Accept-Ranges')).toBe('bytes');
        expect(response.headers.get('Content-Type')).toBe('audio/mpeg');
        expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...FILE.slice(10, 20)]);
        // ASSETS is asked for the whole file, without the Range header
        expect(store.fetch.mock.calls[0][0].headers.get('Range')).toBeNull();
    });

    it('serves the whole file as 200 with Accept-Ranges when no range is asked for', async () => {
        const response = await serveRanged(get(), assets());
        expect(response.status).toBe(200);
        expect(response.headers.get('Accept-Ranges')).toBe('bytes');
        expect((await response.arrayBuffer()).byteLength).toBe(100);
    });

    it('answers a range past the end with 416', async () => {
        const response = await serveRanged(get({ Range: 'bytes=200-' }), assets());
        expect(response.status).toBe(416);
        expect(response.headers.get('Content-Range')).toBe('bytes */100');
    });

    it('passes a missing file through untouched', async () => {
        const response = await serveRanged(get({ Range: 'bytes=0-1' }), assets(404));
        expect(response.status).toBe(404);
    });

    it('ignores Range on HEAD', async () => {
        const response = await serveRanged(get({ Range: 'bytes=0-1' }, 'HEAD'), assets());
        expect(response.status).toBe(200);
        expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    });

    it('only covers the readings', () => {
        expect(isRangedPath('/audio/posts/a.mp3')).toBe(true);
        expect(isRangedPath('/posts/a/')).toBe(false);
    });
});
