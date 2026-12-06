import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://andernet.dev';
const location = { origin: ORIGIN, pathname: '/status/' };

/** A fresh copy of the module: it remembers what it sent for the life of the page. */
const load = async () => {
    vi.resetModules();
    return import('../../modules/error-report.js');
};

const errorEvent = (overrides = {}) => ({
    type: 'error',
    error: new TypeError('x is undefined'),
    filename: `${ORIGIN}/modules/status-page.js`,
    lineno: 212,
    ...overrides,
});

const rejectionEvent = reason => ({ type: 'unhandledrejection', reason });

describe('describeError', () => {
    it("names the class, the site's own script and line, and the page, never the message", async () => {
        const { describeError } = await load();
        const report = describeError(errorEvent(), location);
        expect(report).toEqual({
            kind: 'error',
            name: 'TypeError',
            file: '/modules/status-page.js',
            line: 212,
            page: '/status/',
        });
        expect(JSON.stringify(report)).not.toContain('undefined');
    });

    it('drops an error from another origin, and a muted one with no address', async () => {
        const { describeError } = await load();
        expect(
            describeError(errorEvent({ filename: 'chrome-extension://abc/content.js' }), location)
        ).toBeNull();
        expect(
            describeError(errorEvent({ filename: 'https://evil.example/x.js' }), location)
        ).toBeNull();
        expect(describeError(errorEvent({ filename: '', error: null }), location)).toBeNull();
    });

    it("finds a rejection's script in the first frame of its stack", async () => {
        const { describeError } = await load();
        const error = new RangeError('bad');
        error.stack = `RangeError: bad\n    at load (${ORIGIN}/modules/ui.js:40:7)\n    at ${ORIGIN}/main.js:3:1`;
        expect(describeError(rejectionEvent(error), location)).toEqual({
            kind: 'rejection',
            name: 'RangeError',
            file: '/modules/ui.js',
            line: 40,
            page: '/status/',
        });
    });

    it('reads a Firefox-style frame too', async () => {
        const { firstFrame } = await load();
        expect(firstFrame(`load@${ORIGIN}/modules/ui.js:40:7\n@${ORIGIN}/main.js:3:1`)).toEqual({
            url: `${ORIGIN}/modules/ui.js`,
            line: 40,
        });
    });

    it('sends a rejection with no stack or a non-Error reason without a script', async () => {
        const { describeError } = await load();
        expect(describeError(rejectionEvent('just a string'), location)).toEqual({
            kind: 'rejection',
            name: 'NonError',
            file: '',
            line: 0,
            page: '/status/',
        });
    });
});

describe('reportError', () => {
    let sendBeacon;
    beforeEach(() => {
        sendBeacon = vi.fn(() => true);
        vi.stubGlobal('navigator', { sendBeacon });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('posts the report as a text beacon to /api/client-error', async () => {
        const { reportError } = await load();
        expect(reportError(errorEvent(), { location, base: '/api' })).toBe(true);
        const [url, blob] = sendBeacon.mock.calls[0];
        expect(url).toBe('/api/client-error');
        expect(blob.type).toBe('text/plain');
        expect(JSON.parse(await blob.text())).toMatchObject({ name: 'TypeError', line: 212 });
    });

    it('sends each distinct error once, and at most three per page', async () => {
        const { reportError } = await load();
        const options = { location, base: '/api' };
        reportError(errorEvent(), options);
        reportError(errorEvent(), options);
        for (const lineno of [1, 2, 3, 4]) reportError(errorEvent({ lineno }), options);
        expect(sendBeacon).toHaveBeenCalledTimes(3);
    });

    it('sends nothing off the real site (local dev, e2e, the mirror)', async () => {
        const { reportError } = await load();
        const options = { location, base: 'https://and3rn3t-portfolio.andernet.workers.dev' };
        expect(reportError(errorEvent(), options)).toBe(false);
        expect(sendBeacon).not.toHaveBeenCalled();
    });
});
