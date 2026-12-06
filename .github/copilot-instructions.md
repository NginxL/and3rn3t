# Copilot instructions

Read [`AGENTS.md`](../AGENTS.md) first: stack, commands and conventions live there. This file only
lists what review and completion tools most often get wrong.

- **No bundler in production.** The Worker serves the repo's raw source as static assets, so every file
  the site references must exist and be in `PUBLISHED` (`scripts/site-files.mjs`; `pnpm check:refs` checks it).
  Vite is only the local dev server.
- **Vanilla JS modules, not React.** Browser code lives in `main.js` and `modules/`. Use
  `globalThis`, not `window` or `self` (ESLint enforces it).
- **Design tokens, no hardcoded values** (`pnpm lint:css`): spacing from `--space-*`, type from
  `--font-size-*`, `--font-weight-*`, `--letter-spacing-*`, `--line-height-*`. `clamp()`, `max()`,
  `min()` and `env()` are allowed. Fixed control sizes use `rem`, because the larger spacing tokens
  shrink at 768px and below.
- **Icons** come from the SVG sprite: add one in `scripts/build-icons.mjs`, run
  `pnpm build:icons`, render it with `icon('name')` from `modules/utils/icon.js`.
- **Escape anything interpolated into `innerHTML`** with `escapeHtml()` and validate URLs with
  `safeUrl()` (both in `modules/utils/html.js`).
- **Reuse the shared helpers** in `modules/utils/` (`activity.js`, `data.js` `loadJSON()`,
  `while-visible.js`) instead of copying logic. The Worker imports `activity.js` too.
- **Generated files** (`github-data.json`, `og/default.png`, `posts/`, `projects/`, `404.html`, `feed.xml`,
  `llms.txt`, the sitemap blog and project blocks, and the `<!-- gen:NAME -->` blocks in `index.html`) come from scripts and CI. Edit the
  `*-data.json` files or `scripts/templates/` and run `pnpm generate:site`; don't hand-edit the
  output.
- **Done means** `pnpm validate` passes (lint, Stylelint, format, unit tests, `check:refs`) and,
  for UI changes, `pnpm test:e2e`.
- Conventional commits: `type(scope): description`. Don't commit or deploy unless asked.
