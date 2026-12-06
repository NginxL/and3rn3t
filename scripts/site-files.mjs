/**
 * What the site publishes: the one list of files and folders that reach andernet.dev. Patterns are
 * gitignore-style and anchored with a leading `/`, so they cannot match config, tests or Worker
 * source in subfolders; a trailing `/` is a whole folder.
 *
 * scripts/build-site.mjs copies exactly these into dist-site/ for Workers Static Assets,
 * scripts/check-refs.mjs fails on a reference to anything outside them, and the tests keep the
 * push triggers of deploy-site.yml and e2e.yml (and the rollback pages.yml) in step with them.
 */
export const PUBLISHED = [
  '/*.html',
  '/main.js',
  '/sw.js',
  '/manifest.json',
  '/favicon.svg',
  '/robots.txt',
  '/sitemap.xml',
  '/feed.xml',
  '/llms.txt',
  '/resume.pdf',
  '/CNAME',
  '/experience-data.json',
  '/github-data.json',
  '/posts-data.json',
  '/projects-data.json',
  '/repo-health.json',
  '/lighthouse-history.json',
  // Read by the MCP tools recent_changes and get_stack
  '/data/changelog.json',
  '/data/radar.json',
  '/fonts/',
  '/icons/',
  '/images/',
  '/styles/',
  '/modules/',
  '/og/',
  '/posts/',
  '/projects/',
  '/status/',
  '/lab/',
  '/year/',
  '/changelog/',
  '/radar/',
  '/audio/',
];

/** The same list as GitHub Actions push-trigger globs: `/fonts/` becomes `fonts/**`. */
export const publishedGlobs = () =>
  PUBLISHED.map(pattern => pattern.replace(/^\//, '')).map(pattern =>
    pattern.endsWith('/') ? `${pattern}**` : pattern
  );
