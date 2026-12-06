# AGENTS.md — and3rn3t portfolio

Matt's personal portfolio site. Static-first (vanilla JS `main.js` + `modules/`, `index.html`), served as raw source (no bundler) by one Cloudflare Worker: the pages as Workers Static Assets, copied as-is into `dist-site/` by `pnpm build:site`, and the Worker's own code (`worker/index.js`) for the dynamic parts (API, MCP server, uptime probe, telemetry). GitHub Pages is kept as a dispatch-only rollback (`pages.yml`) for two weeks after the cut-over (#414).

## Stack

- Vanilla JS modules (not React); Vite is only the local dev server (`pnpm dev`); **pnpm** (`pnpm@11`, Node `^24.15.0 || >=26` (jsdom 30 / Vitest 5), `.nvmrc` pinned)
- Cloudflare Worker `and3rn3t-portfolio` (`wrangler.toml`; KV binding `VIEWS_KV`): `/views`, `/activity`, `/health`, `/edge`, `/stats`, `/presence` (a Durable Object) and `/csp-report`
  The Worker answers at `andernet.dev/api/*` (a route in `wrangler.toml`, so the page calls it same-origin) and at its
  `workers.dev` address, where the same paths have no `/api` prefix. `modules/config.js` picks the base by hostname, and
  `sw.js` never caches `/api/`, `/mcp` or `/.well-known/`
  Also on the Worker: a read-only **MCP server** at `andernet.dev/mcp` (`worker/mcp.js` builds the server and `worker/mcp/` holds one file per tool group: profile,
  projects, posts, site-health, prompts-resources and `shared.js` for the result shapes and output schemas; built on `agents` and
  `@modelcontextprotocol/server`, stateless; its tools read the published `*-data.json` files through
  `worker/site-data.js`) and the **agent-discovery documents** (`worker/discovery.js`: `/.well-known/api-catalog`,
  `mcp/server-card.json`, `agent-skills/`, `ai-catalog.json` and `/api/openapi.json`). Each needs its own route in
  `wrangler.toml`; `tests/worker/discovery.test.js` fails when a document or `/mcp` is not routed. Adding a tool or an
  API path means updating the server card, `SKILL_MD` and the OpenAPI document too (tests check they agree).
  The server also offers **prompts** (`brief-for-role`, `compare-projects`, `recent-work`) and **resources** (a post or a
  project as Markdown, `portfolio://posts/{slug}` and `portfolio://projects/{name}`), both in `worker/mcp-content.js` (pure, so
  tests run it directly). A prompt names the tools to use and quotes what was typed; it never states a fact about Matthew
  itself. Adding or renaming one means updating the server card, `SKILL_MD` and `SERVER_VERSION` (a test pins the three lists
  to the version). Prompt and resource calls are not timed on `/status/`: it counts tool calls, and `worker/telemetry.js` has a fixed layout.
  Every MCP tool declares a zod `outputSchema` (an object at the root) and returns `structuredContent` plus the same JSON as text;
  a "no such project or post" reply is `isError` for the model but recorded as a success on `/status/` (`asNotFound`).
  Two tools are MCP Apps, drawn inside Claude: `show_project` (`worker/mcp-app-view.js`) and `show_status`
  (`worker/mcp-app-status.js`, the `/status/` numbers as a panel). Their HTML imports the MCP Apps client from a pinned jsDelivr URL
  (`resourceDomains` in `worker/mcp/shared.js`) and puts data in with `textContent` only; `show_status`'s drawing code is a string
  (`STATUS_RENDER_SOURCE`) that `tests/unit/status-app.test.js` runs in jsdom. `tests/e2e/mcp-apps.spec.js` runs both apps inside the MCP Apps SDK's own host (`AppBridge`, bundled with Vite at test time) with the client script served from the installed package, and fails if `APP_CLIENT_URL`'s pin and the installed `ext-apps` differ. A new app tool needs its own `ui://` resource, an
  `outputSchema`, and an entry in the server card, `SKILL_MD` and `qa-live`'s tool count.
  **Page views** are counted by the `Counter` Durable Object (`worker/counter.js`, binding `COUNTER`, migration `v2`): one
  atomic SQLite row per slug, so overlapping visits cannot lose a count (the KV counter did, #211). The first read seeds the
  row from the KV number, once; KV is then written every 10th count only, so a rollback stays close. Without the binding
  (`pnpm worker:dev` has it; tests without it) `/views` falls back to the old KV read-modify-write.
  **Snapshots** (`worker/snapshot.js`): the five-minute cron (`scheduled()` in `worker/index.js`) refreshes `/activity` and
  `/stats` into `VIEWS_KV` under `snapshot:*`; requests read a snapshot up to 15 minutes old and only build the answer
  themselves when there is none (the Cache API alone was per location and almost always cold). A failed refresh never
  replaces a good snapshot.
  `MCP_LIMITER`, `PRESENCE_LIMITER` and `CSP_LIMITER` are Rate Limiting bindings (approximate, per location; absent locally)
- Tests: Vitest unit + worker (`tests/unit`, `tests/worker`) and Playwright e2e + axe (`tests/e2e`, served from the raw source like production)
- Shared browser/Worker helpers live in `modules/utils/` (`html.js` escaping, `activity.js`, `data.js`, `icon.js`, `while-visible.js`); the Worker imports them too
- CI workflows (`.github/workflows/`):
  - `e2e.yml` (PRs only): Playwright + axe on two shards, only when a change can affect it (published files, specs, config, dependencies, or a non-site file a spec loads: `scripts/zone-headers.mjs`, `worker/csp-report.js` and the `worker/telemetry.js` it imports). A spec, or a file it imports, that pulls in a new outside file needs that file added to `E2E_PATTERNS` (`tests/unit/pages-workflow.test.js` follows imports transitively and fails otherwise). The workflow starts on every PR and filters inside (a `changes` job), so its `E2E result` job always reports: green when the tests passed or did not apply, red when they failed. Require `E2E result` on `main`, never the shard jobs (a skipped one reports nothing)
  - `quality.yml` (PRs only): `pnpm validate && pnpm check:generated` in one job. `check:generated` (`scripts/check-generated.mjs`) is the single list of generated paths, and it also rebuilds `modules/wasm/hero-core.wasm` from `assembly/hero-sim.ts` (run `pnpm build:wasm` after editing the source)
  - `deploy-site.yml`: a `verify` job (the same command as Quality) gates the deploy, which runs `pnpm deploy:worker`: it builds `dist-site/` (the files in `PUBLISHED`, `scripts/site-files.mjs`; the service worker's build id; `_headers` with the security headers, the Link header and the CSP and its hashes) and uploads the site and the Worker as one version tagged with the commit. Then Lighthouse, desktop and mobile (push only). It triggers on a change to a published path or to the Worker, its config or the build (`on.push.paths`, kept in step with `PUBLISHED` by `tests/unit/pages-workflow.test.js`), so a merge to main deploys the Worker too. Needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Add any new root asset to `PUBLISHED` and to the trigger or it 404s in production (or never deploys)
  - `pages.yml`: the GitHub Pages rollback, dispatch-only, with its own copy of the allowlist (the same test keeps it equal to `PUBLISHED`). Delete it and the Pages site two weeks after the cut-over
  - `lighthouse.yml`: weekly and manual Lighthouse runs. Configs: `.lighthouserc.cjs` (desktop) and `.lighthouserc.mobile.cjs`; performance is an `error` at 0.9. Measure with the build served gzipped (an uncompressed static server under-scores mobile badly).
  - `update-github-data.yml`: daily refresh of `github-data.json`, `repo-health.json` (#449: per curated or starred repo, CI on the latest commit from push runs only, the latest release and the last push; it holds no run time or id, so it changes only when a result does; `modules/project-health.js` fills each card's and project page's `[data-health]` line from it, and `get_project`/`show_project` return it), `lighthouse-history.json` (#453, `scripts/update-lighthouse-history.mjs`: a row per new Lighthouse run and form factor from the `lighthouse-results` artifacts of lighthouse.yml and the post-deploy audits, the median-performance run of the three; artifacts expire after 90 days, the file keeps the rows; `/status/` draws the trend from it in the browser, `--days 90` back-fills), `data/changelog.json` (#451, `scripts/update-changelog.mjs`: human PRs merged into main, `feat`/`fix`/`perf`/unprefixed titles; a `Changelog: <text>` line in the PR body rewords it, `Changelog: skip` or the `no-changelog` label leaves it out; rendered to `/changelog/` and `/changelog/feed.xml`), the README featured projects and the OG card (it renders only when `.github/og-inputs.sha256` changes; the card shows contributions as "4.6k", and the hash rounds the same way, so the render happens about once in four days, not daily), then dispatches `pages.yml`
  - `site-diff.yml` (PRs, report only): builds `dist-site/` for the PR and for main and keeps one comment up to date (`scripts/site-diff.mjs`): file and size totals, each page's first load (HTML, stylesheets, scripts and their static imports, gzipped), files added, removed and changed, and CSP hash changes. Skips forks and Dependabot (read-only token)
  - `weekly-digest.yml`: Mondays 09:00 UTC (and on demand) opens one `digest`-labelled "Week in review" issue from `scripts/weekly-digest.mjs` (live numbers from `/api/stats` and `/api/edge`; the week's deploys, red runs on main, re-run PR checks, the scheduled checks, open Renovate PRs, and the progress of plans #458 and #428) and closes last week's. A source that fails shows "no data"; the run doesn't fail
  - `year-review.yml`: on 1 January (and on demand, with a `year` input) collects the year's public GitHub numbers into `data/years/<yyyy>.json` (`scripts/year-review.mjs`), renders `/year/<yyyy>/` and its card, and opens a PR for Matt to merge (never auto-merged). A year that has ended is `final` and is not collected again without `force`. A run before the year ends is a preview: the page says which day its numbers run to
  - `site-check.yml` (daily live-site checks, including the `uptime-probe` job), `snake.yml` (README snake on the `output` branch), `codeql.yml`, `gitleaks.yml`, `dependency-review.yml`, `actionlint.yml`, `consistency.yml`, `labeler.yml`, `label-sync.yml`. Release Drafter and Stale were removed (listed in `.consistency-ignore` so workspace sync does not re-create them)

## Commands

```bash
pnpm install
pnpm dev             # vite dev server (production ships raw source, there is no build)
pnpm validate        # lint + lint:css + format:check + test:unit + check:refs + check:copy + build:worker (dry run) ← done-gate
pnpm lint:css        # stylelint: spacing/type must use design-system tokens
pnpm check:refs      # every file the site references exists and is published (PUBLISHED, scripts/site-files.mjs)
pnpm check:copy      # copy rule: no gendered pronouns about Matt in the data files, worker text or llms.txt
pnpm test            # unit + e2e
pnpm test:coverage   # unit and worker coverage report (text summary + coverage/ html); a report, not a gate
pnpm worker:dev      # wrangler dev worker/index.js
pnpm build:worker    # wrangler deploy --dry-run
pnpm build:site      # dist-site/: what the Worker serves as static assets, with _headers
pnpm deploy:worker   # deploy-site.yml runs it on merge; by hand only when asked. Builds the site, tags the version with the short SHA (/api/edge reports it)
pnpm check:agent-ready # report-only scan of the live site (isitagentready.com); never fails
pnpm check:worker-deployed # report-only: is the live Worker's tagged commit at or past the last worker/ change? (daily in site-check.yml)
pnpm eval:ask --serve # by hand (recommended): prints a localhost page; open it in your own Chrome and click Run, to run the on-device ask over questions with known answers with your own model
pnpm eval:ask        # by hand: the same, in a separate Chrome it launches over the debugging port (fresh profile: the model may never install there); refuses to download the model (several GB) without --download
pnpm check:bfcache   # by hand: does each page come back from the back/forward cache? (needs `pnpm exec playwright install chromium`; targets the live site; exit 1 if not)
pnpm check:probe     # FAILS if the uptime probe has been quiet for 15+ minutes or its last check failed (daily in site-check.yml)
pnpm zone            # dry run: how the live Cloudflare zone differs from scripts/cloudflare-zone.mjs
pnpm zone --apply    # only when asked; `--only tls` limits it to one group
```

## Conventions

- `github-data.json` / `og/` are generated by CI — don't hand-edit
  (regenerate the OG cards locally with `pnpm generate:og`; they are drawn by `scripts/og-card.mjs`).
  `og/default.png` is the home page's card; `og/posts/<slug>.png` and `og/projects/<slug>.png` are one per post and per
  project page without a screenshot crop (`scripts/og-pages.mjs` lists them, #407). A page uses its card only when the
  file exists, so a new post shows the default card until the daily data workflow renders its own (its hash covers the
  posts and projects). A render on macOS differs from CI's byte for byte, which is harmless: CI only re-renders when the
  inputs change. `github-data.json` is slimmed to the
  fields the site reads; if a module needs another field, add it to `REPO_FIELDS`/`USER_FIELDS`
  in `update-github-data.yml`.
- `posts/`, `projects/`, `404.html`, `feed.xml`, `llms.txt`, the sitemap blog and project blocks and the blocks in `index.html` between
  `<!-- gen:NAME -->` markers (project cards, experience, education, writing) are generated by
  `pnpm generate:site` from `posts-data.json`, `projects-data.json`, `experience-data.json` and
  the starred-repo list in `github-data.json`; CI fails on a diff and the daily data workflow
  re-runs it. Edit the data files or `scripts/templates/`, not the generated HTML. Only stable
  facts are baked in (the cards and project pages show no live numbers),
  because `pnpm build:site` hashes every `*.html` into the service worker's cache id. The same run writes
  `images/projects/<name>-cover-{light,dark}.svg` for projects without a screenshot. `projects/<slug>/` pages
  are pre-rendered by `scripts/templates/project-page.mjs`; the `@view-transition` opt-in must stay an inline
  `<style>` in each page's `<head>` (`VIEW_TRANSITION_CSS`, see `scripts/templates/chrome.mjs`).
- **CSS** is the design system in `styles/` (Phase 10, `docs/ROADMAP-archive.md`): `core.css` (cascade layers, tokens,
  nav, footer and primitives; every page), `article.css` (project, post and 404 pages) and `home.css` (the
  home page, including its base: the reset, body type and the phone-sized scale). The old `styles.css` is
  gone. Rules for `styles/`:
  - The layer order (`scale, reset, tokens, base, components, sections, utilities`) is declared first in
    `index.html`'s `<head>`, in `scripts/templates/chrome.mjs` **and** at the top of `core.css`; keep them
    identical. Layers are ordered by first appearance, so an `@layer` that comes earlier (e.g. inline
    critical CSS) silently fixes the wrong order.
  - The shared scale (`--space-*`, `--font-size-*`) is in the `scale` layer so a page can adjust it:
    `home.css` makes it a step tighter on phones (a test pins the values), and a page without that
    (project, post, 404) keeps the desktop scale. Don't redefine a scale token in `tokens`; use a new name.
  - Colour comes from semantic tokens (`--surface`, `--text`, `--muted`, `--border`, `--accent`, …) defined once
    with `light-dark()`. Stylelint rejects hex/`rgb()`/named colours in `styles/` outside the token block.
  - `<html data-theme>` is the theme (set before first paint); there is no `body.dark-theme` class.
  - **CSS before script** (Phase 15.11): where a CSS feature is Baseline and the effect is cosmetic, it replaces the script and
    there is no fallback, as `.reading-progress` always did. The home bar's hairline is a scroll timeline (`nav-rule` in
    `core.css`, `@supports (animation-timeline: scroll())`; the generated pages render the bar with `.scrolled` already on, so
    they keep their line from the top). The dev terminal fades in from `@starting-style`. `settled()` in `tests/e2e/fixtures.js`
    ignores scroll-driven animations, which never finish. Not worth doing, measured: a toast's slide-in (its element is always
    rendered, so `@starting-style` does not fire), the scroll spy (`aria-current` is an attribute, CSS cannot set it), the theme
    switch's view-transition origin and the uptime strip's readout (both need the pointer or a rect).
- Project screenshots are captured by hand: `pnpm capture:screenshots [name]` opens each project's
  `screenshot.url` (in `projects-data.json`) and writes `images/projects/`. Look at the result before
  committing; a demo behind a login (homehub) or showing an empty state needs another URL or none.
- Icons come from an SVG sprite: edit `scripts/build-icons.mjs`, run `pnpm build:icons`, use `icon('name')`.
- The logo (favicon, PWA and touch icons, the MCP server's icon) is drawn once in `scripts/brand-mark.mjs`: edit it there, run `pnpm build:brand`, commit the SVGs and PNGs it writes. The dark tile is the site; the green `icons/agent.*` tile is for machine-facing endpoints.
- `CNAME`, `feed.xml`, `manifest.json` are deploy-sensitive; touch with care.
- **For crawlers and AI agents:** `robots.txt` allows everything and carries the Content Signals
  (`search`, `ai-input`, `ai-train`, all yes); keep one group per user agent. `llms.txt` is generated
  (`scripts/templates/llms.mjs`). Cloudflare serves every page as Markdown to `Accept: text/markdown`,
  converted in source order, so `index.html` keeps its `<dialog>`s after the footer.
  `tests/unit/agent-content.test.js` guards all three.
- **Cloudflare zone settings** (SSL mode, minimum TLS, AI crawler policies) are written down in
  `GROUPS` in `scripts/cloudflare-zone.mjs`; change them there, not in the dashboard. The token is
  `token=<value>` in a gitignored `.cloudflare.env`. SSL mode is `full`, never `strict` (GitHub Pages
  has no certificate for `andernet.dev`), and it applies to every hostname on the zone, so check the
  other subdomains after changing it.
  The `config` group (`scripts/zone-config.mjs`) is a configuration rule that turns Scrape Shield's Email Address
  Obfuscation off for `andernet.dev` only: it hid nothing (the address is in the JSON-LD) and its `email-decode` script
  was the only live source of Trusted Types reports (#396). The token needs **Zone > Config Rules > Edit** for it.
  **The CSP and the `Link` header ship in `_headers`** (`pnpm build:site`, from `scripts/zone-headers.mjs`), with
  the pages they cover. The CSP is **report-only** and allows inline scripts and `<style>` elements by hash,
  computed from the pages at build time, so a changed inline block is covered by the same deploy: no zone apply.
  The zone's `headers` group now sets only the security headers (`zoneHeaderRules`), for the Worker's own
  responses (`/api/*`, `/mcp`) that `_headers` does not reach; it must never set a CSP again, or its hashes
  (as old as the last apply) override the build's. Everything is scoped to `http.host eq "andernet.dev"` (the
  zone carries ~20 other apps). The script owns only rules whose ref starts with `andernet-`; a PUT replaces a
  whole phase, so it sends the others back unchanged.
  **Trusted Types** (Phase 15.10, report-only like the rest): `require-trusted-types-for 'script'` and `trusted-types andernet
andernet-loader`. Every first-party `innerHTML =` and script `src =` goes through `modules/utils/html.js`
  (`trustedHtml`, `trustedScriptUrl`; its `createHTML` passes markup through, so the call sites must build it from
  `escapeHtml`'d data, and its `createScriptURL` only allows this site and Cloudflare's analytics script); the inline analytics
  loader in `index.html` makes its own `andernet-loader` policy. A new bare `innerHTML =` fails
  `tests/e2e/csp-report.spec.js`, which browses every page in both themes plus the palette and
  easter egg under the real policy and expects zero reports. The Worker records a Trusted Types report as the directive and
  `sink:<name>` (`sinkName`, a fixed list; never the value). Changing the inline loader or the directives ships with the
  next deploy (the Worker that counts the new directives is in the same version).
  The CSP is report-only and has `report-uri /api/csp-report`: browsers post what it would have blocked to
  `worker/csp-report.js`, which keeps only a directive, a blocked host or keyword and a page path (no query,
  address or user agent; reports about other sites are ignored; always a 204). `/status/` shows the count for the
  last 7 days; a steady zero over a couple of weeks is the evidence for enforcing the policy (a separate decision).
  `CSP_REPORTING_SINCE` (`wrangler.toml` `[vars]`) is the day reporting started (2026-11-13). If the CSP or its
  `report-uri` is ever taken out, empty it: `/status/` then shows a dash and "reporting is not switched on yet"
  instead of a zero, because a zero from before anything could report looks like assurance. Check first: `curl -sI https://andernet.dev/ | grep -i report-only` must show `report-uri /api/csp-report`.
  `tests/e2e/csp-report.spec.js` puts the real policy on the local pages, so a page that breaks it fails there.
  `security-txt` publishes `/.well-known/security.txt` through Cloudflare.
  The `cache` group is retired (empty, so an apply removes the old rule): on Workers Static Assets the Worker
  answers in front of the cache and each deploy is a new version, so there is nothing to cache or purge.
  `cacheRules()` (`scripts/zone-cache.mjs`) and `headerRules()` stay only for the `pages.yml` rollback, which
  needs them re-applied from the commit before the cut-over.
  Zone tracing (Cloudflare Traces) is a dashboard toggle (Observability > Traces for the domain), not scripted:
  set the default sample rate to about 10% and add a trace rule at 100% for `/api/*` and `/mcp`.
- **Prerender on hover**: every generated page and `index.html` carry the same inline `<script type="speculationrules">`
  (`SPECULATION_RULES` in `scripts/templates/chrome.mjs`, a unit test keeps `index.html` identical): hovering a project or post link
  prerenders it in Chromium (Cloudflare's Speed Brain adds its own conservative prefetch). The rules are hashed into the CSP
  like any inline script; the build puts the new hash in `_headers`, so no zone apply is needed. A prerendered page runs its scripts
  early: anything that counts a visit or times a request waits for `whenActivated()` (`modules/utils/activation.js`; the view
  counter and the edge receipt do; presence already waits for the tab to be visible). `tests/e2e/prerender.spec.js` cannot see a
  prerender succeed (Chromium turns prerendering off while DevTools is attached, which Playwright always is); it checks the browser
  accepts the rules under the real policy and that hovering a link tries one.
- **Ask the portfolio, on device** (lab experiment `ask`, Phase 15.14; `modules/ask.js`, wired into `modules/command-palette.js`):
  in the palette, a question of 4 or more characters adds an "Ask" option when the switch is on and Chrome's Prompt API
  (`LanguageModel`, stable for web pages in Chrome 148) does not say it is unavailable. **The model selects, the site speaks:** it is
  given the site's own list (id, title, summary, tags for every project and post, about 1,100 tokens) as the system message, the
  question only as the user message, and a JSON schema whose ids are an `enum` of the real ones, so it can only answer with
  pages that exist; `parsePicks` and the palette's own item lookup check that again. What is shown is the palette's own items
  for the picked pages and a note that a model chose them and can be wrong; the model writes no sentence about anyone. Unavailable,
  too long, failing and "nothing fits" each have their own note and fall back to the plain search. `pnpm eval:ask` is the measure
  (right page first / among the picks / declines an unanswerable question / ids that are not on the site, which is the reason to
  drop it). **Measured 2026-11-18** (Chrome 157, 15 questions, one run each): right page first 12 of 13, among the picks 12 of 13, declines
  2 of 2, ids not on the site 0, first answer about 9 s and later ones under 2 s. The first prompt never declined (a page for every question,
  even "capital of Australia"); the answer now starts with `fits` and the model is shown one question that does not fit, which fixed that
  and cost one right answer. A weather question was a bad negative (the site has a weather app), so the negatives are off-topic. Prefer `--serve`: it runs in your own Chrome, with your profile and a real click for the download's user gesture. The
  launching mode needs plain Chrome attached over the debugging port (Playwright's own launch flags switch the model off:
  `availability()` is `unavailable` under them, `downloadable` in plain Chrome) and a fresh profile there sat at `downloading`
  with nothing fetched for ten minutes, so do not rely on it.
- **Back/forward cache** (Phase 15.12): the live pages are restored from it in Chromium, with the real presence socket open (and, at the time,
  the guestbook's Turnstile iframe loaded), because `initPresence` closes its socket on `visibilitychange` to hidden (before the page is frozen)
  and opens a new one on visible; the shared hero and the edge widget ride that, so a restore needs no extra code.
  `pnpm check:bfcache` measures it (full Chromium, not the headless shell, which opts out; Playwright's `goBack()` and
  `waitForURL` wait for a `load` a restore never fires, so the script polls the URL). Chrome no longer refuses `unload` handlers
  or `no-store`, but Firefox and Safari refuse `unload`, so `tests/unit/bfcache-guards.test.js` forbids one and checks the presence close.
  Not tested: Safari and Firefox themselves.
- **Shared hero (lab experiment `hero-shared`)**: everyone with it on bends the same flow field. `modules/hero-share.js` rides
  the presence socket the page already holds (`onPresenceMessage`, `onPresenceOpen` and `sendPresence` in `modules/edge.js`,
  so "N here now" still counts a page once): it sends `share` to opt in, then `g <x> <y>` (a pointer position over the hero,
  0 to 255 each) at most every 150 ms, only while at least two pages have opted in, only over the hero, only in a visible
  tab. `worker/presence.js` relays a gust to the other opted-in pages and stores nothing (the opt-in is the socket's
  attachment, which survives hibernation; the last-gust time is in memory only). Limits, because each incoming message wakes
  the billed object: 25 pages take part (`MAX_SHARING`, the next gets `{share:false}`), a gust within 100 ms of the last is
  dropped, anything else a page sends is closed with 1008 as before. A remote gust calls the hero's `nudge()`, the same input
  as a local pointer at 0.7 strength, so the WASM and GPU sims are unchanged. Known and accepted: one address can fill the 25
  seats (the object keeps no address), which only denies the experiment to others, never the count.
- **GPU hero (experiment)**: `/?hero=gpu` runs the hero's flow field on the GPU (`modules/hero-gpu.js`, WebGPU: the
  `assembly/hero-sim.ts` step ported to a WGSL compute shader, a trail texture that fades, one line-list draw). It is off unless
  asked for (the default page never loads it; `tests/e2e/hero-gpu.spec.js` checks), and `&particles=60000` sets the count (800 to
  1,000,000; the default density gives about a thousand). It resolves null **before touching the canvas** when there is no adapter
  or a shader fails, so `main.js` falls back to the WASM field on the same canvas: a canvas keeps its first context type, so
  once the WebGPU context is taken there is no way back to 2D (the context is created last). Stroke opacity falls with
  `sqrt(2500 / count)` because additive strokes at tens of thousands of particles saturate to white through the headline.
  `appState.managers.heroCanvas.stats()` reads `{ kind, particles, fps, frameMs }` in the console. Its e2e runs Chromium with the
  WebGPU flags (real Metal adapter on a Mac) and skips where there is no adapter, as in CI. Numbers and the decision not to make
  it the default are in the decision log of the roadmap archive (`docs/ROADMAP-archive.md`, 14.6).
- **WebMCP** (`modules/webmcp.js`): in a browser that has `document.modelContext`, `main.js` loads the module on idle
  and registers five tools (search, list and open projects, set the theme, draft a contact message). Other browsers are
  never sent it (`tests/e2e/webmcp.spec.js` asserts that). The contact tool fills the form and **never submits**, and
  never touches the honeypot field; its limits are tested against the form's own attributes in `index.html`.
- **Observability and alerts** (Phase 12). The Worker writes one Analytics Engine point per API request and MCP tool
  call to `portfolio_metrics` (layout in `worker/telemetry.js`: a fixed route, status, time and a browser/agent
  guess; no address, no user agent, and presence and CSP-report requests are not recorded), probes the home page every
  five minutes (`worker/probe.js`, the cron in `wrangler.toml`), and has traces and Issues on. `/api/stats`
  (`worker/stats.js`, cached five minutes, fixed queries, any section `null` when it cannot be read) feeds `/status/` and
  the MCP tool `get_site_stats`. Nothing published counts visitors over time or says where they are.
  - **Real-browser check** (`worker/browser-check.js`, #415): a second cron (06:30 UTC) opens `/`, the newest post and
    `/status/` in real Chrome through Browser Run (the `BROWSER` binding) and writes one `browser` point per page: policy
    violations, console errors (failed requests to other origins are left out), LCP, layout shift, and for `/` whether going
    back restores it from the back/forward cache (`n/a` when the browser has the cache off, as Puppeteer does by default).
    Details per page go to Workers Logs as `browser_check_page`. The check page answers its own view-count POST so it is
    never a view. `scripts/check-browser.mjs` (Site Check, daily) opens one issue on a regression or a stopped check; its
    rules must match `browserPageProblems` in `modules/status-page.js` (a unit test compares them).
  - **Signed agents** (`worker/web-bot-auth.js`): a request carrying a Web Bot Auth signature (RFC 9421, tag `web-bot-auth`,
    `Signature-Agent` naming the agent's key directory) is checked after the response is sent and recorded as `blob5` of its
    `request` point: `valid`, `invalid` or `unchecked` (`unsigned` for everything else; points before 2026-11 have none).
    `/api/stats` and `/status/` show the share of agent calls that were valid once 20 were checked. It only counts: a valid
    signature proves a held key, not who is behind it, and nothing is allowed or blocked on it. The directory is fetched from
    a host the sender names, so the fetch is https-only, host-name-only, fixed path, 2 s, 16 KB, no redirects, cached an hour
    and capped at 10 uncached fetches a minute per isolate. Neither the agent's host nor its address is recorded or logged
    (an agent on a personal domain would identify a person); logs hold only the outcome and a reason code.
    Cloudflare documents no field a Pro-plan Worker can read for its own verification result, which is why the Worker verifies.
  - **Zone queries must filter `requestSource = 'eyeball'`.** About 8% of the site's logged requests are Cloudflare's own
    Early Hints probing (`earlyHintsCache`), mostly logged as 504s with no origin: a query that counts them reports a
    constant outage that no visitor sees.
  - **`pnpm check:probe`** (the `uptime-probe` job in `site-check.yml`, daily) fails when the probe has been quiet for
    over 15 minutes or its last check failed. Cloudflare Monitors cannot do that: a query with no rows gives them nothing
    to evaluate.
  - **Dashboard-only alerts** (Observability > Alerts > Monitors has no API, so they are not in the repo: recreate them
    from here if they are lost), each emailing Matt. Every query below was run against the live data:
    1. _Site availability_, SLO 99.5%, dataset `events.httpRequests`: bad =
       `clientRequestHttpHost = 'andernet.dev' AND requestSource = 'eyeball' AND edgeResponseStatus >= 500`, total = the
       same without the status. It includes the GitHub Pages origin failing (503, 522), which the Worker's numbers
       never see; the last 24 h were 99.91%.
    2. _API latency_, anomaly, dataset `events.analyticsEngine.portfolio_metrics`:
       `SELECT quantileExactWeighted(0.95)(double2, sampleInterval) AS p95 FROM events.analyticsEngine.portfolio_metrics WHERE blob1 = 'request' AND index1 IN ('/health','/views','/edge') AND timestamp >= NOW() - INTERVAL '1' HOUR`
       (not `/activity`: a cache miss waits for GitHub and takes seconds).
    3. _Probe failing_, threshold of 3 or more, same dataset:
       `SELECT COUNT(*) AS failed FROM events.analyticsEngine.portfolio_metrics WHERE blob1 = 'probe' AND blob2 = 'fail' AND timestamp >= NOW() - INTERVAL '15' MINUTE`.
       If the dashboard does not offer the Analytics Engine dataset to Monitors, skip 2 and 3: `check:probe` covers 3.
       Also: a Health Check on the GitHub Pages origin (Pro includes 10) with its notification on, and a Workers Issues
       automation that emails new issues.
- **Planning lives in GitHub issues** (since 2026-12-04): labels `priority: *`, `size: *` and `moonshot`. Record a decision on the
  issue or PR that makes it. There is no `ROADMAP.md` any more; `docs/ROADMAP-archive.md` is the frozen history (Phases 1–15 and the
  decision log to 2026-11-18): read it, don't add to it.
- Conventional commits: `type(scope): description`.
- Don't commit or deploy unless explicitly asked.

## Startup and budgets

- `main.js` runs a short critical path (service worker and global handlers, theme, menu, navigation, the UI
  shell), fires `app:ready`, then starts every other feature on its own: near-viewport features with
  `whenNear`, the rest with `whenIdle`. **Do not `await` one optional feature before starting another**, and
  do not import a feature statically from `main.js`. A feature must also work, or degrade, before its module has
  loaded (the contact form is a plain POST; palette and help keys go through `installGlobalShortcuts`, which also owns
  `g` then h/a/p/c because that needs no module). Use `whenNear` (a real timer, not `requestIdleCallback`'s
  `timeout`, which is a deadline) for features that serve a section the visitor may never reach.
- `tests/e2e/budgets.spec.js` holds the budgets: by `app:ready`, at most 10 script files and 60 KB; settled, at
  most 28 files, 130 KB and 0.01 CLS. Measure before changing them (the history is in `docs/ROADMAP-archive.md`, Phase 10.6).
