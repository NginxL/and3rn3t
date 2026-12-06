import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildId } from '../../scripts/build-site.mjs';
import { PUBLISHED, publishedGlobs } from '../../scripts/site-files.mjs';

// jsdom replaces URL, so build the path with join rather than fileURLToPath(new URL(...))
const read = file => readFileSync(join(import.meta.dirname, '..', '..', file), 'utf8');

/** The push trigger's `paths:` globs, from the `on:` block of a workflow file. */
const pushPaths = file =>
    [
        ...(read(file).match(/^\s+paths:\n([\s\S]*?)\n\s*workflow_dispatch:/m)?.[1] ?? '').matchAll(
            /-\s+'([^']+)'/g
        ),
    ].map(match => match[1]);

/** The E2E_PATTERNS globs from e2e.yml's `changes` job, one per line of a block scalar. */
const e2ePatterns = () =>
    (read('.github/workflows/e2e.yml').match(/E2E_PATTERNS: \|\n([\s\S]*?)\n\s*run: \|/)?.[1] ?? '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

/** The rollback workflow's own copy of the allowlist (pages.yml sparse-checkout). */
const pagesAllowlist = () =>
    (
        read('.github/workflows/pages.yml')
            .match(/sparse-checkout: \|\n([\s\S]*?)\n\s*sparse-checkout-cone-mode/)?.[1]
            .match(/^\s+\S+\s*$/gm) ?? []
    ).map(line => line.trim());

describe('deploy trigger (deploy-site.yml)', () => {
    const DEPLOY = '.github/workflows/deploy-site.yml';

    it('reads the publish allowlist', () => {
        expect(publishedGlobs().length).toBeGreaterThan(10);
    });

    // A file the site publishes but the trigger misses would merge without ever going live.
    it('deploys on a change to every published path', () => {
        const triggers = pushPaths(DEPLOY);
        for (const glob of publishedGlobs()) {
            expect(triggers, `${glob} is published but does not trigger a deploy`).toContain(glob);
        }
    });

    // The Worker ships in the same version as the pages, so a change to it deploys too
    it('deploys on a change to the Worker, its config, the build and the workflow itself', () => {
        const triggers = pushPaths(DEPLOY);
        for (const file of [
            'worker/mcp.js',
            'wrangler.toml',
            'scripts/build-site.mjs',
            'scripts/site-files.mjs',
            'scripts/zone-headers.mjs',
            'pnpm-lock.yaml',
            DEPLOY,
        ]) {
            expect(triggeredBy(triggers, file), file).toBe(true);
        }
    });

    it('gates the deploy on the fast checks', () => {
        expect(read(DEPLOY)).toMatch(/deploy:\n\s+needs: verify/);
    });

    it('deploys with the script that builds the site first and tags the version', () => {
        expect(read(DEPLOY)).toContain('run: pnpm deploy:worker');
        const scripts = JSON.parse(read('package.json')).scripts;
        expect(scripts['deploy:worker']).toMatch(/^pnpm build:site && wrangler deploy --tag /);
    });
});

describe('rollback (pages.yml)', () => {
    it('only runs when dispatched by hand', () => {
        const on = read('.github/workflows/pages.yml').match(/^on:\n([\s\S]*?)\n\S/m)?.[1] ?? '';
        expect(on.trim()).toBe('workflow_dispatch:');
    });

    // A rollback must publish the same files the Worker serves
    it('publishes the same files as the Worker', () => {
        expect(pagesAllowlist()).toEqual(PUBLISHED);
    });
});

/** True when a trigger glob list would fire for this repo-relative file path. */
const triggeredBy = (globs, file) =>
    globs.some(glob => {
        if (glob === file) return true;
        if (glob.endsWith('/**')) return file.startsWith(glob.slice(0, -2));
        if (glob.startsWith('*.')) return !file.includes('/') && file.endsWith(glob.slice(1));
        return false;
    });

/**
 * Every repo file the specs load, directly or through other files' static imports, outside
 * tests/e2e, as repo-relative paths. Following the imports matters: csp-report.spec.js imports
 * worker/csp-report.js, which imports worker/telemetry.js.
 */
const filesLoadedBySpecs = () => {
    const root = join(import.meta.dirname, '..', '..');
    const pending = readdirSync(join(root, 'tests', 'e2e'))
        .filter(file => file.endsWith('.js'))
        .map(file => `tests/e2e/${file}`);
    const seen = new Set();
    while (pending.length > 0) {
        const file = pending.pop();
        if (seen.has(file)) continue;
        seen.add(file);
        for (const [, specifier] of read(file).matchAll(
            /(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g
        )) {
            const target = posix.normalize(posix.join(posix.dirname(file), specifier));
            if (/\.m?js$/.test(target) && existsSync(join(root, target))) pending.push(target);
        }
    }
    return [...seen].filter(file => !file.startsWith('tests/e2e/'));
};

describe('E2E trigger (e2e.yml)', () => {
    const triggers = e2ePatterns();

    it('reads the trigger list', () => {
        expect(triggers.length).toBeGreaterThan(10);
    });

    // A published file the trigger misses would reach production with no browser test run.
    it('runs on a change to every published path', () => {
        for (const glob of publishedGlobs()) {
            expect(triggers, `${glob} is published but does not trigger E2E`).toContain(glob);
        }
    });

    // The specs mock the Worker, but a few import its helpers directly: a change to those, or to
    // anything they import in turn, must run.
    it('runs on a change to every file the specs load', () => {
        const loaded = filesLoadedBySpecs();
        expect(loaded).toContain('worker/telemetry.js'); // the transitive case, so the walk is proven
        for (const file of loaded) {
            expect(triggeredBy(triggers, file), `${file} is loaded by a spec`).toBe(true);
        }
    });

    it('runs on a change to the specs, their config and the dependencies', () => {
        for (const file of ['tests/e2e/a11y.spec.js', 'playwright.config.js', 'pnpm-lock.yaml']) {
            expect(triggeredBy(triggers, file), file).toBe(true);
        }
    });

    it('does not run for a worker-only change', () => {
        expect(triggeredBy(triggers, 'worker/mcp.js')).toBe(false);
    });

    // A path filter on the trigger would skip the whole workflow and leave no status to require.
    it('starts on every pull request and reports one result to require', () => {
        const workflow = read('.github/workflows/e2e.yml');
        expect(workflow.match(/^on:\n([\s\S]*?)\npermissions:/m)?.[1]).not.toContain('paths:');
        expect(workflow).toMatch(
            /result:\n\s+name: E2E result\n\s+needs: \[changes, e2e\]\n\s+if: always\(\)/
        );
    });

    it('runs every shard it declares, and Quality no longer runs E2E', () => {
        const workflow = read('.github/workflows/e2e.yml');
        const shards = [...workflow.matchAll(/shard: \[([^\]]+)\]/g)][0][1].split(',').length;
        expect(workflow).toContain(`--shard=\${{ matrix.shard }}/${shards}`);
        expect(read('.github/workflows/quality.yml')).not.toMatch(/playwright|test:e2e/);
    });
});

describe('service worker build id (scripts/build-site.mjs)', () => {
    // sw.js serves these cache-first, under a cache named by the build id. If a changed file
    // does not change the id, returning visitors keep the old copy.
    it.each([
        'fonts/inter-variable.woff2',
        'icons/sprite.svg',
        'images/x.png',
        'main.js',
        'index.html',
    ])('changes when %s changes', file => {
        const root = mkdtempSync(join(tmpdir(), 'build-id-'));
        mkdirSync(join(root, dirname(file)), { recursive: true });
        writeFileSync(join(root, file), 'one');
        const before = buildId(root);
        writeFileSync(join(root, file), 'two');
        expect(buildId(root)).not.toBe(before);
        rmSync(root, { recursive: true, force: true });
    });

    // The daily data refresh must not make every visitor re-download the site
    it.each(['posts/x/index.html', 'og/x.png', 'github-data.json'])(
        'stays when %s changes',
        file => {
            const root = mkdtempSync(join(tmpdir(), 'build-id-'));
            mkdirSync(join(root, dirname(file)), { recursive: true });
            writeFileSync(join(root, 'main.js'), 'code');
            writeFileSync(join(root, file), 'one');
            const before = buildId(root);
            writeFileSync(join(root, file), 'two');
            expect(buildId(root)).toBe(before);
            rmSync(root, { recursive: true, force: true });
        }
    );

    it('serves those file types cache-first', () => {
        const sw = read('sw.js');
        for (const extension of ['.svg', '.png', '.woff2']) expect(sw).toContain(`'${extension}'`);
    });
});
