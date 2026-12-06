# CLAUDE.md — and3rn3t portfolio

**Read `AGENTS.md` first — it is the single source of truth for stack, commands, and conventions.** This file only holds Claude-specific additions.

## Claude-specific notes

- Run `pnpm validate` before declaring a change done.
- Prefer the Cloudflare MCP connector (Cowork sessions) for inspecting the Worker/KV over guessing from config.
- Repo skills live in `.claude/skills/`: `ship-worker` and `zone-apply` change production and only run when Matt names them ("deploy", "run pnpm zone --only headers --apply"); `qa-live` is read-only. Subagents in `.claude/agents/`: `csp-reviewer` (does a change need the CSP hashes re-applied?) and `lighthouse-triage` (runner noise or real regression?).
- A PreToolUse hook (`.claude/hooks/guard-generated.mjs`) blocks Edit/Write on generated files (`posts/`, `projects/`, `status/`, `year/`, `data/years/`, `feed.xml`, `llms.txt`, `404.html`, `github-data.json`, the cover SVGs, and the `gen:` regions of `index.html` and the project/blog entries of `sitemap.xml`) and names the data file or template to edit instead. Run `pnpm generate:site` from Bash to regenerate; that is not blocked.
- `.mcp.json` registers the site's own `/mcp` and the Cloudflare API MCP; Claude Code asks for approval the first time.

## CSS Guidelines

**Always use CSS variables from the design system.** No hardcoded values.

### Typography Scale

- Font sizes: Use `--font-size-xs` through `--font-size-7xl` (never hardcode `0.75rem`, `1rem`, etc.)
- Line heights: Use `--line-height-tight` (1.2), `--line-height-snug` (1.375), `--line-height-normal` (1.5), `--line-height-relaxed` (1.625), `--line-height-loose` (1.75)
- Font weights: Use `--font-weight-light`, `--font-weight-normal`, `--font-weight-medium`, `--font-weight-semibold`, `--font-weight-bold`
- Letter spacing: Use `--letter-spacing-tight` (-0.02em), `--letter-spacing-normal` (0), `--letter-spacing-wide` (0.06em), `--letter-spacing-wider` (0.1em)

### Spacing Scale (8px base)

- **NEVER use hardcoded px/rem values for padding, margin, or gap.**
- Use: `--space-1` (4px), `--space-2` (8px), `--space-3` (12px), `--space-4` (16px), `--space-5` (20px), `--space-6` (24px), `--space-8` (32px), `--space-10` (40px), `--space-12` (48px), `--space-16` (64px), `--space-20` (80px), `--space-24` (96px), `--space-32` (128px)
- Example: `padding: var(--space-3) var(--space-4)` not `padding: 12px 16px`

### Responsive Typography

- Hero/display text may use `clamp()` for responsive scaling (documented exceptions only)
- Example: `font-size: clamp(2.75rem, 6.5vw, 4.5rem);`

### Colour (new design system, `styles/`)

- Use the semantic tokens from `styles/core.css`: `--surface`, `--surface-raised`, `--text`, `--muted`, `--border`, `--accent`, `--accent-contrast`. Each is defined once with `light-dark()`.
- Never write a hex, `rgb()` or named colour in `styles/`; Stylelint fails it. Only the token block in `core.css` may, behind a `stylelint-disable` comment.
- Layer order and new-class-name rules are in `AGENTS.md`.

### Validation

- `pnpm validate` will catch linting, formatting, failing unit tests, and broken or unpublished file references (`pnpm check:refs`) and gendered pronouns in the site's own words (`pnpm check:copy`).
- `pnpm lint:css` (Stylelint, part of `validate`) fails on raw px/rem/em lengths in padding, margin, gap, font-size and letter-spacing, and on raw line-height or font-weight numbers. A raw length is allowed only _inside_ `clamp()`, `max()`, `min()` or `env()`, not beside them (`max(var(--space-4), env(...)) 12px` still fails). A value with no matching token needs `/* stylelint-disable-next-line declaration-property-value-disallowed-list -- reason */`; a disable that no longer suppresses anything also fails.
