/**
 * The PR site diff (scripts/site-diff.mjs, #450): what counts as a page's first load, how CSP
 * hashes are read, and what the comment says.
 */
import { describe, expect, it } from 'vitest';

import {
    MARKER,
    cspHashes,
    diffSites,
    firstLoad,
    pageAssets,
    renderComment,
    staticImports,
} from '../../scripts/site-diff.mjs';

const site = files =>
    new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text)]));

const PAGE = `<!doctype html><html><head>
<link rel="stylesheet" href="/styles/core.css" />
<link rel="preload" href="/fonts/a.woff2" as="font" />
<link rel="stylesheet" href="https://example.com/x.css" />
<script src="/modules/page.js" type="module"></script>
<script src="//cdn.example/y.js"></script>
</head><body></body></html>`;

const base = () =>
    site({
        '/index.html': PAGE,
        '/styles/core.css': 'body{color:red}',
        '/modules/page.js': "import { a } from './utils/a.js';\nimport('./lazy.js');",
        '/modules/utils/a.js': "export * from '../b.js'; export const a = 1;",
        '/modules/b.js': 'export const b = 2;',
        '/modules/lazy.js': 'x'.repeat(5000),
        '/fonts/a.woff2': 'font',
        '/_headers': "/*\n  Content-Security-Policy: script-src 'self' 'sha256-AAA=' 'sha256-BBB='",
    });

describe('pageAssets', () => {
    it("names this origin's stylesheets and scripts, not fonts or other origins", () => {
        expect(pageAssets(PAGE).sort()).toEqual(['/modules/page.js', '/styles/core.css']);
    });
});

describe('staticImports', () => {
    it('resolves static imports and re-exports, and skips dynamic import()', () => {
        expect(
            staticImports(
                "import x from './x.js';\nimport './side.js';\nexport { y } from '../y.js';\nimport('./lazy.js');",
                '/modules/sub/page.js'
            )
        ).toEqual(['/modules/sub/x.js', '/modules/sub/side.js', '/modules/y.js']);
    });
});

describe('firstLoad', () => {
    it('follows static imports transitively and leaves lazy modules out', () => {
        const { files } = firstLoad(base(), '/index.html');
        // the page, core.css, page.js, a.js, b.js
        expect(files).toBe(5);
    });
});

describe('cspHashes', () => {
    it('reads the hash sources from _headers', () => {
        expect([...cspHashes(base())]).toEqual(["'sha256-AAA='", "'sha256-BBB='"]);
        expect(cspHashes(site({})).size).toBe(0);
    });
});

describe('diffSites and renderComment', () => {
    it('says there is nothing to deploy when the builds are the same', () => {
        const comment = renderComment(diffSites(base(), base()));
        expect(comment.startsWith(MARKER)).toBe(true);
        expect(comment).toContain('No change to the published site');
        expect(comment).not.toContain('|');
    });

    it('lists added, removed and changed files, page weight and CSP changes', () => {
        const head = base();
        head.set('/modules/b.js', Buffer.from(`export const b = '${'z'.repeat(3000)}';`));
        head.set('/new/index.html', Buffer.from(PAGE));
        head.delete('/fonts/a.woff2');
        head.set(
            '/_headers',
            Buffer.from(
                "/*\n  Content-Security-Policy: script-src 'self' 'sha256-AAA=' 'sha256-CCC='"
            )
        );
        const diff = diffSites(base(), head);
        expect(diff.added).toEqual(['/new/index.html']);
        expect(diff.removed).toEqual(['/fonts/a.woff2']);
        expect(diff.changed).toEqual(['/_headers', '/modules/b.js']);
        expect(diff.csp).toEqual({ added: ["'sha256-CCC='"], removed: ["'sha256-BBB='"] });
        // b.js is a static import of the home page, so its first load grew; the new page is new
        const home = diff.pages.find(p => p.page === '/index.html');
        expect(home.after).toBeGreaterThan(home.before);
        expect(diff.pages.find(p => p.page === '/new/index.html').before).toBeNull();

        const comment = renderComment(diff);
        expect(comment).toContain('| Published files | 8 | 8 | ±0 |');
        expect(comment).toContain('| `/` |');
        expect(comment).toContain('| `/new/` | new |');
        expect(comment).toContain("- added `'sha256-CCC='`");
        expect(comment).toContain("- removed `'sha256-BBB='`");
        expect(comment).toContain('<summary>Files added (1)</summary>');
        expect(comment).toContain('<summary>Files removed (1)</summary>');
    });

    it('a lazy module changing moves no first load', () => {
        const head = base();
        head.set('/modules/lazy.js', Buffer.from('y'.repeat(9000)));
        const diff = diffSites(base(), head);
        expect(diff.changed).toEqual(['/modules/lazy.js']);
        expect(diff.pages).toEqual([]);
        expect(renderComment(diff)).toContain('No CSP hash changed.');
    });

    it('folds the pages past the first five into one row with the range', () => {
        const files = {};
        for (let i = 0; i < 8; i += 1) files[`/p${i}/index.html`] = PAGE;
        files['/styles/core.css'] = 'a';
        const before = site(files);
        const after = site({ ...files, '/styles/core.css': 'abc'.repeat(2000) });
        const comment = renderComment(diffSites(before, after));
        expect(comment).toMatch(/\| 3 more pages \| \| \| \+\d+ B \|/);
    });
});
