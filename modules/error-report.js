/**
 * Report an uncaught error or unhandled rejection to the Worker (worker/client-error.js), so a bug
 * that only visitors hit is counted on /status/ (#406). main.js imports this only when an error
 * happens, so a page without errors never loads it.
 *
 * What is sent is the error's class, error or rejection, which of the site's own scripts and the
 * line, and the page path. Never the message (it can hold page content or an address), the stack, a
 * query or anything about the visitor. An error from a script on another origin (a browser
 * extension, a third-party script) is not the site's, so it is not sent at all.
 */

import { WORKER_BASE } from './config.js';

/** Enough to see a pattern; a page stuck in an error loop must not flood the endpoint. */
const MAX_REPORTS_PER_PAGE = 3;
const sent = new Set();

/**
 * Where an error came from: the script's path and line when it is on this origin, `null` when it
 * is on another one, and `{ file: '', line: 0 }` when the browser says nothing.
 * @param {string | undefined} url - the script's address (an ErrorEvent's filename, or a stack frame)
 * @param {number | undefined} line
 * @param {string} origin - this page's origin
 * @returns {{ file: string, line: number } | null}
 */
export function locate(url, line, origin) {
    if (!url) return { file: '', line: 0 };
    try {
        const parsed = new URL(url, origin);
        if (parsed.origin !== origin) return null;
        return { file: parsed.pathname, line: Number.isInteger(line) ? line : 0 };
    } catch {
        return null;
    }
}

/** The first frame of a stack that names a script and a line: `{ url, line }`, or undefined. */
export function firstFrame(stack) {
    const match = /(https?:\/\/[^\s)]+?):(\d+)(?::\d+)?\)?(?:\n|$)/m.exec(String(stack ?? ''));
    return match ? { url: match[1], line: Number(match[2]) } : undefined;
}

/**
 * What to send for an ErrorEvent or a PromiseRejectionEvent, or null when it is not the site's.
 * @param {ErrorEvent | PromiseRejectionEvent} event
 * @param {{ origin: string, pathname: string }} location
 * @returns {{ kind: 'error' | 'rejection', name: string, file: string, line: number, page: string } | null}
 */
export function describeError(event, location) {
    const rejection = event.type === 'unhandledrejection';
    // An error with no script address is a muted one from another origin ("Script error.")
    if (!rejection && !event.filename) return null;
    const error = rejection ? event.reason : event.error;
    const name = error instanceof Error ? error.name : rejection ? 'NonError' : 'Error';
    const frame = rejection ? firstFrame(error?.stack) : undefined;
    const where = rejection
        ? locate(frame?.url, frame?.line, location.origin)
        : locate(event.filename, event.lineno, location.origin);
    if (!where) return null;
    return {
        kind: rejection ? 'rejection' : 'error',
        name,
        file: where.file,
        line: where.line,
        page: location.pathname,
    };
}

/**
 * Send one report, at most MAX_REPORTS_PER_PAGE per page and each distinct one once. Only from the
 * real site: local dev, e2e runs and the mirror would count their own errors as the site's.
 * @returns {boolean} whether a report was sent
 */
export function reportError(event, { location = globalThis.location, base = WORKER_BASE } = {}) {
    if (base !== '/api' || !globalThis.navigator?.sendBeacon) return false;
    const report = describeError(event, location);
    if (!report) return false;
    const key = `${report.kind}|${report.name}|${report.file}|${report.line}`;
    if (sent.has(key) || sent.size >= MAX_REPORTS_PER_PAGE) return false;
    sent.add(key);
    // text/plain keeps the beacon a simple request; the Worker reads the body as JSON either way
    return globalThis.navigator.sendBeacon(
        `${base}/client-error`,
        new Blob([JSON.stringify(report)], { type: 'text/plain' })
    );
}
