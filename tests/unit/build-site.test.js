/**
 * The Workers Static Assets build (#414): what reaches the site, and the _headers file that
 * carries the headers the zone's Transform Rules sent on GitHub Pages.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
    buildSite,
    headersFile,
    MAX_HEADERS_LINE,
    OUT_DIR,
    publishedFiles,
    WORKERS_DEV,
} from '../../scripts/build-site.mjs';
import { buildCsp, inlineHashes, LINK_HEADER } from '../../scripts/zone-headers.mjs';

const ROOT = join(import.meta.dirname, '..', '..');

describe('publishedFiles', () => {
    const files = publishedFiles(ROOT);

    it('has the pages, the code and the data the site needs', () => {
        for (const file of [
            'index.html',
            '404.html',
            'offline.html',
            'sw.js',
            'main.js',
            'llms.txt',
        ]) {
            expect(files).toContain(file);
        }
        expect(files.some(file => file.startsWith('posts/'))).toBe(true);
        expect(files.some(file => file.startsWith('modules/'))).toBe(true);
    });

    it('never has the Worker, the tests, the scripts or config', () => {
        for (const file of files) {
            expect(file).not.toMatch(/^(worker|tests|scripts|node_modules)\//);
            expect(file).not.toMatch(/(^|\/)package\.json$|wrangler\.toml$|\.config\./);
        }
    });

    it('leaves out CNAME, which only GitHub Pages reads', () => {
        expect(files).not.toContain('CNAME');
    });
});

describe('headersFile', () => {
    const hashes = inlineHashes(ROOT);
    const text = headersFile(hashes);
    const lines = text.split('\n');

    it('sends the CSP on every response, as one header, with the hashes of the inline code', () => {
        expect(lines[0]).toBe('/*');
        expect(text).toContain(`  content-security-policy-report-only: ${buildCsp(hashes)}`);
    });

    it('fits the 2,000 characters a line that _headers allows', () => {
        expect(Math.max(...lines.map(line => line.length))).toBeLessThanOrEqual(MAX_HEADERS_LINE);
    });

    it('sends the Link header on the pages', () => {
        expect(text).toMatch(
            new RegExp(
                `^/posts/\\*\\n  link: ${LINK_HEADER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
                'm'
            )
        );
    });

    it('keeps the workers.dev copy of the site out of search results', () => {
        expect(text).toContain(`${WORKERS_DEV}/*\n  x-robots-tag: noindex`);
    });

    it('refuses a line that is too long', () => {
        const long = { scripts: Array(40).fill(`'sha256-${'a'.repeat(44)}'`), styles: [] };
        expect(() => headersFile(long)).toThrow(/over 2000 characters/);
    });
});

describe('buildSite', () => {
    const out = join(ROOT, OUT_DIR);
    afterAll(() => rmSync(out, { recursive: true, force: true }));

    it('writes the site, a stamped service worker and _headers', () => {
        const { files, id } = buildSite(ROOT);
        expect(files).toBeGreaterThan(50);
        expect(id).toMatch(/^[0-9a-f]{12}$/);
        expect(readFileSync(join(out, 'sw.js'), 'utf8')).toContain(`const BUILD_ID = '${id}'`);
        expect(existsSync(join(out, '_headers'))).toBe(true);
        expect(existsSync(join(out, 'worker'))).toBe(false);
    });
});
