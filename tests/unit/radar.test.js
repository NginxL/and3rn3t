/**
 * The tech radar (scripts/update-radar.mjs, scripts/templates/radar-page.mjs, #454): reading
 * dependency files, folding packages into families, placing entries in rings, and the page.
 */
import { describe, expect, it } from 'vitest';

import {
    RING_LIMITS,
    buildRadar,
    familyOf,
    parseCargo,
    parsePackageJson,
    parsePackageSwift,
    parsePyproject,
    parseRequirements,
    repoDependencies,
} from '../../scripts/update-radar.mjs';
import {
    blipPositions,
    numberBlips,
    renderRadarPage,
} from '../../scripts/templates/radar-page.mjs';

const NOW = new Date('2026-12-06T00:00:00Z');
const daysAgo = days => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const repo = (name, files, { days = 10, archived = false } = {}) => ({
    name,
    committedAt: daysAgo(days),
    archived,
    files,
});
const pkg = (dependencies = {}, devDependencies = {}) => ({
    packageJson: JSON.stringify({ dependencies, devDependencies }),
});

describe('parsers', () => {
    it('reads package.json, and survives a broken one', () => {
        expect(
            parsePackageJson('{"dependencies":{"react":"1"},"devDependencies":{"vite":"1"}}')
        ).toEqual({
            runtime: ['react'],
            dev: ['vite'],
        });
        expect(parsePackageJson('{not json')).toEqual({ runtime: [], dev: [] });
    });

    it('reads pyproject.toml: project, optional, groups and poetry, without python', () => {
        const toml = `[project]
name = "x"
dependencies = [
  "httpx[http2]>=0.27",  # comment
  "Py_YAML; python_version > '3.9'",
]

[project.optional-dependencies]
dev = ["pytest>=8", "ruff"]

[dependency-groups]
lint = ["mypy"]

[tool.poetry.dependencies]
python = "^3.11"
rich = "^13"
`;
        expect(parsePyproject(toml)).toEqual([
            'httpx',
            'py-yaml',
            'pytest',
            'ruff',
            'mypy',
            'rich',
        ]);
    });

    it('reads requirements.txt, skipping options and comments', () => {
        expect(parseRequirements('# deps\nflask==3.0\n-r base.txt\n\nnumpy>=2 # math\n')).toEqual([
            'flask',
            'numpy',
        ]);
    });

    it('reads Cargo.toml dependency tables', () => {
        const toml = `[package]\nname = "hack"\n\n[dependencies]\nserde = { version = "1" }\nrand = "0.8"\n\n[dev-dependencies]\ncriterion = "0.5"\n\n[target.'cfg(wasm)'.dependencies]\nweb-sys = "0.3"\n`;
        expect(parseCargo(toml)).toEqual(['serde', 'rand', 'criterion', 'web-sys']);
    });

    it('reads Package.swift package URLs', () => {
        const swift = `.package(url: "https://github.com/apple/swift-algorithms.git", from: "1.0.0"),
  .package(name: "TCA", url: "https://github.com/pointfreeco/swift-composable-architecture", from: "1.0.0")`;
        expect(parsePackageSwift(swift)).toEqual([
            'swift-algorithms',
            'swift-composable-architecture',
        ]);
    });
});

describe('families', () => {
    it('folds a family into one entry and leaves the rest alone', () => {
        expect(familyOf('react-dom')).toBe('React');
        expect(familyOf('@radix-ui/react-slot')).toBe('Radix UI');
        expect(familyOf('typescript-eslint')).toBe('ESLint');
        expect(familyOf('eslint-plugin-react-hooks')).toBe('ESLint');
        expect(familyOf('@vitejs/plugin-react')).toBe('Vite');
        expect(familyOf('pytest-cov')).toBe('pytest');
        expect(familyOf('zod')).toBe('zod');
    });

    it('lists each family once per quadrant, without @types or leftovers like "."', () => {
        const deps = repoDependencies(
            repo('a', {
                ...pkg(
                    { react: '1', 'react-dom': '1' },
                    { '@types/react': '1', vite: '1', '@vitejs/plugin-react': '1' }
                ),
                requirements: '-e .\n.\nflask\n',
            })
        );
        expect(deps).toEqual([
            { name: 'React', quadrant: 'Web libraries' },
            { name: 'Vite', quadrant: 'Web tooling' },
            { name: 'Flask', quadrant: 'Python' },
        ]);
    });
});

describe('buildRadar', () => {
    it('rings an entry by the active repositories that use it', () => {
        const repos = [
            repo('a', pkg({ react: '1', zod: '1', marked: '1', dayjs: '1' })),
            repo('b', pkg({ react: '1', zod: '1' })),
            repo('c', pkg({ react: '1' })),
            // Archived: never active, however recent its last commit
            repo('d', pkg({ react: '1', marked: '1' }), { archived: true, days: 1 }),
            repo('e', pkg({ dayjs: '1' }), { days: 300 }),
            repo('f', pkg({ moment: '1' }), { days: 400 }),
        ];
        // a uses dayjs and is active, so it is trial; check assess with a repo of its own
        const ring = name => buildRadar(repos, {}, NOW).find(blip => blip.name === name)?.ring;
        expect(ring('React')).toBe('adopt');
        expect(ring('zod')).toBe('trial');
        expect(ring('moment')).toBe('hold');
        const assess = buildRadar([repo('e', pkg({ dayjs: '1' }), { days: 300 })], {}, NOW);
        expect(assess[0].ring).toBe('assess');
        const react = buildRadar(repos, {}, NOW).find(blip => blip.name === 'React');
        expect(react).toMatchObject({ activeRepos: 3, repos: ['a', 'b', 'c', 'd'] });
    });

    it('lets the overrides hide an entry and pin a ring', () => {
        const repos = [repo('a', pkg({ react: '1', clsx: '1' }))];
        const blips = buildRadar(repos, { hide: ['clsx'], pin: { React: 'hold' } }, NOW);
        expect(blips).toEqual([
            expect.objectContaining({ name: 'React', ring: 'hold', pinned: true }),
        ]);
    });

    it('puts an entry in the quadrant it is used in most', () => {
        const repos = [
            repo('a', pkg({}, { zod: '1' })),
            repo('b', pkg({}, { zod: '1' })),
            repo('c', pkg({ zod: '1' })),
        ];
        expect(buildRadar(repos, {}, NOW)[0].quadrant).toBe('Web tooling');
    });

    it('keeps at most RING_LIMITS entries per ring, the most used first', () => {
        const names = Array.from({ length: 12 }, (_, i) => `lib-${String(i).padStart(2, '0')}`);
        const repos = [
            repo('a', pkg(Object.fromEntries(names.map(n => [n, '1'])))),
            repo('b', pkg({ 'lib-11': '1' })),
        ];
        const trial = buildRadar(repos, {}, NOW).filter(blip => blip.ring === 'trial');
        expect(trial).toHaveLength(RING_LIMITS.trial);
        expect(trial[0].name).toBe('lib-11');
    });
});

describe('the page', () => {
    const blip = (name, quadrant, ring, extra = {}) => ({
        name,
        quadrant,
        ring,
        pinned: false,
        repos: ['and3rn3t'],
        activeRepos: 1,
        ...extra,
    });

    it('places every blip inside its ring band and quadrant', () => {
        const bands = { adopt: [0, 140], trial: [140, 210], assess: [210, 260], hold: [260, 300] };
        for (const [ring, [inner, outer]] of Object.entries(bands)) {
            for (const [q, [sx, sy]] of [
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, 1],
            ].entries()) {
                for (const { x, y } of blipPositions(8, q, ring)) {
                    const dx = x - 320;
                    const dy = y - 320;
                    const r = Math.hypot(dx, dy);
                    expect(r).toBeGreaterThan(inner);
                    expect(r).toBeLessThan(outer);
                    expect(Math.sign(dx)).toBe(sx);
                    expect(Math.sign(dy)).toBe(sy);
                }
            }
        }
    });

    it('numbers blips by quadrant then ring, and the lists match the drawing', () => {
        const blips = [
            blip('ruff', 'Python', 'trial'),
            blip('marked', 'Web libraries', 'hold', { activeRepos: 0, repos: ['a', 'b'] }),
            blip('React', 'Web libraries', 'adopt', { pinned: true }),
        ];
        expect(numberBlips(blips).map(b => `${b.number} ${b.name}`)).toEqual([
            '1 React',
            '2 marked',
            '3 ruff',
        ]);
        const html = renderRadarPage({ asOf: '2026-12-06', repositories: 51, blips });
        expect(html).toContain('<h1 class="radar-title">What I build with</h1>');
        expect(html).toContain('aria-hidden="true"');
        expect(html).toContain('<li class="radar-entry" value="2">');
        expect(html).toContain('0 active of 2 repositories');
        expect(html).toContain('placed by hand');
        expect(html).toContain('href="https://github.com/and3rn3t/and3rn3t"');
        expect(html).toContain('Nothing here yet.');
        expect(html).toContain('<link rel="canonical" href="https://andernet.dev/radar/"');
    });

    it('escapes names from the data', () => {
        const html = renderRadarPage({
            asOf: '2026-12-06',
            repositories: 1,
            blips: [blip('<script>', 'Web libraries', 'adopt', { repos: ['<x>'] })],
        });
        expect(html).not.toContain('<script>a');
        expect(html).toContain('&lt;script&gt;');
    });
});
