/**
 * POST /client-error: the site's own pages say that one of their scripts threw (an uncaught error
 * or an unhandled rejection), so a bug that only visitors hit shows up on /status/ (#406).
 *
 * Built like csp-report.js, because anyone can post here: the body is capped, an address may send
 * only so many a minute, and the answer is always an empty 204. What is kept is four short values,
 * each from a fixed list or a strict pattern: the error's class (TypeError, ...), whether it was an
 * error or a rejection, which of the site's own scripts and the line, and the page path. Never the
 * message (it can hold page content or an address), a stack, a query, the user agent or the address.
 *
 * Workers-compatible: no Node built-ins.
 */

import { methodNotAllowed } from './http.js';
import { recordClientError } from './telemetry.js';

const MAX_BODY_BYTES = 2048;
const MAX_LINE = 100_000;

/** The error classes worth naming; anything else (a custom class, a guess) is "other". */
export const ERROR_NAMES = new Set([
    'Error',
    'TypeError',
    'ReferenceError',
    'RangeError',
    'SyntaxError',
    'URIError',
    'EvalError',
    'AggregateError',
    'DOMException',
    'AbortError',
    'NotAllowedError',
    'NotFoundError',
    'NotSupportedError',
    'InvalidStateError',
    'NetworkError',
    'QuotaExceededError',
    'SecurityError',
    'TimeoutError',
    'DataCloneError',
    // A promise rejected with something that is not an Error (a string, an object)
    'NonError',
]);

const KINDS = new Set(['error', 'rejection']);

/** One of the site's own scripts: main.js, sw.js or a module. Anything else is not ours to count. */
const OWN_SCRIPT = /^\/(?:main\.js|sw\.js|modules\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.js)$/;
/** A page path as the site has them: lowercase words, slashes, dots. */
const PAGE_PATH = /^\/[a-z0-9\-./]{0,99}$/;

const asText = value => (typeof value === 'string' ? value : '');

/** @returns {string} a known class name, or "other" */
export function errorName(raw) {
    const name = asText(raw);
    return ERROR_NAMES.has(name) ? name : 'other';
}

/** @returns {string} the script's path when it is one of the site's own, else "unknown" */
export function scriptPath(raw) {
    const path = asText(raw);
    return OWN_SCRIPT.test(path) ? path : 'unknown';
}

/** @returns {string} the page path, or "other" for anything that does not look like one */
export function pagePath(raw) {
    const path = asText(raw).split(/[?#]/)[0].toLowerCase();
    return PAGE_PATH.test(path) ? path : 'other';
}

/** @returns {number} a line number, or 0 */
export function lineNumber(raw) {
    const line = Number(raw);
    return Number.isInteger(line) && line > 0 && line <= MAX_LINE ? line : 0;
}

/**
 * The report in a body, or null when it is not one.
 * @param {string} raw
 * @returns {{ name: string, kind: string, file: string, line: number, page: string } | null}
 */
export function parseClientError(raw) {
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!data || typeof data !== 'object' || !KINDS.has(data.kind)) return null;
    return {
        name: errorName(data.name),
        kind: data.kind,
        file: scriptPath(data.file),
        line: lineNumber(data.line),
        page: pagePath(data.page),
    };
}

/** The body as text, or null when it says (or turns out) to be larger than `max` bytes. */
async function readCapped(request, max) {
    if (Number(request.headers.get('Content-Length')) > max) return null;
    const text = await request.text();
    return new TextEncoder().encode(text).byteLength > max ? null : text;
}

/**
 * @param {Request} request
 * @param {{ CSP_LIMITER?: { limit: Function }, METRICS?: object }} env
 */
export async function handleClientError(request, env) {
    if (request.method !== 'POST') {
        return methodNotAllowed(request, 'POST');
    }
    const done = () => new Response(null, { status: 204 });

    // The CSP reports' limiter, with its own key: both are browser reports of the same size
    if (env.CSP_LIMITER) {
        const key = `client-error:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
        const { success } = await env.CSP_LIMITER.limit({ key });
        if (!success) return done();
    }
    try {
        const raw = await readCapped(request, MAX_BODY_BYTES);
        const report = raw === null ? null : parseClientError(raw);
        if (report) recordClientError(env, report);
    } catch {
        // Not a report we can read
    }
    return done();
}
