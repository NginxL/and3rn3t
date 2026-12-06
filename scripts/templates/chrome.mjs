/**
 * The parts every generated page shares: the <head>, the navigation bar and the footer.
 * Used by the project pages, the post pages and the 404 page.
 */

import { escapeHtml as esc } from '../../modules/utils/html.js';
import { icon } from '../../modules/utils/icon.js';
import { reviewYears, yearPath } from './years.mjs';

export const SITE = 'https://andernet.dev';
export const AUTHOR = 'Matthew Anderson';
export const CF_BEACON_TOKEN = '883fb1c6a2c744d4b745475d92f474bf';

/** JSON for an inline <script>: keep "<" from ever closing the tag. */
export const jsonLd = data => JSON.stringify(data, null, 2).replaceAll('<', '\\u003c');

/*
 * The inline blocks every page's <head> shares: index.html carries them in its gen:head and
 * gen:analytics regions (written by `pnpm generate:site`, checked by `check:generated`), and
 * renderHead() puts the same text in every generated page. The policy allows inline code by the
 * hash of its exact text, so one copy means one hash. The build writes the hashes into _headers
 * (scripts/build-site.mjs), so a change ships with the next deploy.
 *
 * The text is laid out as Prettier formats index.html, at the head's indentation: keep it that
 * way, or the hash changes along with the formatting.
 */

/**
 * Cross-document view transitions: opt in, and switch the animation off for reduced motion.
 *
 * This must be INLINE in every page's <head>, not in a stylesheet: Chrome reads the opt-in when
 * the page is revealed, and with an external stylesheet it sometimes does that before the sheet
 * is applied and aborts the transition ("opt-in disabled", an unhandled rejection in the
 * console). Measured: the rule in styles/core.css aborted 8 of 15 card-to-page navigations;
 * inline, 0 of 15. Both pages of a navigation must opt in, so every page carries it.
 */
export const VIEW_TRANSITION_CSS = `@view-transition {
        navigation: auto;
      }
      @media (prefers-reduced-motion: reduce) {
        ::view-transition-group(*),
        ::view-transition-old(*),
        ::view-transition-new(*) {
          animation: none !important;
        }
      }`;

/**
 * The cascade layer order, lowest priority first, then the view transition opt-in. Layers are
 * ordered by first appearance, so this must come before any other style.
 */
const HEAD_STYLE = `
      @layer scale, reset, tokens, base, components, sections, utilities;
      /* Opts in to view transitions. Identical to VIEW_TRANSITION_CSS in scripts/templates/chrome.mjs
         (a unit test checks); it must be inline, see the note there. */
      ${VIEW_TRANSITION_CSS}
    `;

/**
 * Prerender a project or post page when the visitor hovers its link (Chromium; other browsers
 * ignore it). Cloudflare's Speed Brain adds a conservative prefetch of every link on top. A
 * prerendered page runs its scripts early: see modules/utils/activation.js.
 */
const SPECULATION_RULES_JSON = `
      {
        "prerender": [
          { "where": { "href_matches": ["/projects/*", "/posts/*"] }, "eagerness": "moderate" }
        ]
      }
    `;
export const SPECULATION_RULES = JSON.parse(SPECULATION_RULES_JSON);

/**
 * The theme, before first paint: sets <html data-theme>, which styles/core.css resolves with
 * light-dark(). With no script, the OS preference applies on its own.
 */
const THEME_SCRIPT = `
      (function () {
        var theme = null;
        try {
          theme = localStorage.getItem('theme');
        } catch (e) {}
        var dark =
          theme === 'dark' ||
          (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      })();
    `;

/**
 * The shared blocks, as they sit in a <head> indented by four spaces (the first line's indent is
 * the caller's). index.html's gen:head region and renderHead() both use this.
 * @returns {string}
 */
export function renderHeadBlocks() {
  return `<!-- Cascade layer order, lowest priority first. Layers are ordered by first appearance, so
         this must come before any other style. Keep it identical to the statement at the top of
         styles/core.css. -->
    <style>${HEAD_STYLE}</style>
    <!-- Prerender a project or post page on hover. The policy lists its hash, so a change needs
         \`pnpm zone --only headers --apply\`. -->
    <script type="speculationrules">${SPECULATION_RULES_JSON}</script>
    <!-- The theme before first paint: sets color-scheme through <html data-theme>, which the
         design tokens in styles/core.css resolve with light-dark(). -->
    <script>${THEME_SCRIPT}</script>`;
}

/**
 * Cloudflare Web Analytics on the home page, loaded after first paint. Failure is harmless. Its
 * address goes through its own Trusted Types policy (named in the CSP): an inline script cannot
 * import html.js without delay. The generated pages load the beacon directly (PAGE_SCRIPTS).
 * @returns {string} index.html's gen:analytics region
 */
export function renderAnalyticsLoader() {
  return `<script>
      setTimeout(() => {
        const script = document.createElement('script');
        const url = 'https://static.cloudflareinsights.com/beacon.min.js';
        let policy = null;
        try {
          policy = window.trustedTypes?.createPolicy('andernet-loader', {
            createScriptURL: u => {
              if (u !== url) throw new TypeError('Unexpected script address');
              return u;
            },
          });
        } catch {}
        script.defer = true;
        script.src = policy ? policy.createScriptURL(url) : url;
        script.setAttribute(
          'data-cf-beacon',
          '{"token": "${CF_BEACON_TOKEN}", "spa": true}'
        );
        document.head.appendChild(script);
      }, 500);
    </script>`;
}

/**
 * @param {object} page
 * @param {string} page.title - the full <title>
 * @param {string} page.description
 * @param {string | null} page.path - the page's path on the site, e.g. "/projects/health/"; null for none
 * @param {string} [page.image] - an absolute URL for the share card
 * @param {'website' | 'article'} [page.type]
 * @param {object[]} [page.structuredData] - JSON-LD objects
 * @param {string} [page.robots] - the robots meta content
 * @param {string} [page.extraMeta] - more <meta> tags (an article's date, author and tags)
 * @param {string[]} [page.stylesheets] - more stylesheets, loaded after article.css
 * @returns {string} a complete <head> element
 */
export function renderHead({
  title,
  description,
  path,
  image = `${SITE}/og/default.png`,
  type = 'website',
  structuredData = [],
  robots = 'index, follow, max-image-preview:large',
  extraMeta = '',
  stylesheets = [],
}) {
  // A page with no address of its own (the 404 page) has no canonical or og:url
  const url = path ? `${SITE}${path}` : null;
  return `<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    ${renderHeadBlocks()}
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <meta name="author" content="${AUTHOR}" />
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="#fbfbf8" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0b0d0b" />
    <meta name="robots" content="${robots}" />
${url ? `    <link rel="canonical" href="${url}" />\n` : ''}    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.json" />
    <link rel="alternate" type="application/rss+xml" title="${AUTHOR}'s Blog" href="/feed.xml" />

    <meta property="og:type" content="${type}" />
    <meta property="og:site_name" content="Matthew Anderson Portfolio" />
${url ? `    <meta property="og:url" content="${url}" />\n` : ''}    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(title)}" />
    <meta name="twitter:description" content="${esc(description)}" />
    <meta name="twitter:image" content="${image}" />
${extraMeta ? `${extraMeta}\n` : ''}
    <!-- Names a project's image and title for the transition between its card and its page.
         A classic script in the head: it must listen before the page first renders. -->
    <script src="/modules/page-transitions.js"></script>
    <link rel="preload" href="/fonts/inter-variable.woff2" as="font" type="font/woff2" crossorigin />
    <link
      rel="preload"
      href="/fonts/jetbrains-mono-500.woff2"
      as="font"
      type="font/woff2"
      crossorigin
    />
    <link rel="stylesheet" href="/styles/core.css" />
    <link rel="stylesheet" href="/styles/article.css" />${stylesheets
      .map(href => `\n    <link rel="stylesheet" href="${href}" />`)
      .join('')}
${structuredData
  .map(
    data => `    <script type="application/ld+json">
${jsonLd(data)}
    </script>`
  )
  .join('\n')}
  </head>`;
}

/**
 * The bar across the top of a generated page: home, a way back, and the theme toggle.
 * @param {{ backHref: string, backLabel: string }} back
 * @returns {string}
 */
export function renderNav({ backHref, backLabel }) {
  return `<nav class="site-nav scrolled" aria-label="Main navigation">
      <div class="wrap site-nav__inner">
        <a href="/" class="site-nav__logo">@and3rn3t</a>
        <div class="site-nav__actions">
          <a class="link site-nav__back" href="${esc(backHref)}">${esc(backLabel)}</a>
          <button
            type="button"
            class="icon-button"
            id="theme-toggle"
            aria-label="Switch to dark theme"
            title="Switch to dark theme (T)"
          >
            ${icon('moon')}
          </button>
        </div>
      </div>
    </nav>`;
}

/**
 * One side of a previous/next pager, or an empty cell that keeps the other side in its column.
 * @param {{ href: string, title: string, label: string } | null} link
 * @param {'prev' | 'next'} direction
 * @returns {string}
 */
export function renderPagerLink(link, direction) {
  if (!link) return '<span></span>';
  return `<a class="pager__link pager__link--${direction}" href="${esc(link.href)}" rel="${direction}">
            <span class="eyebrow">${esc(link.label)}</span>
            <span class="pager__title">${esc(link.title)}</span>
          </a>`;
}

/**
 * The footer's link to the newest year-in-review page (#448), or nothing before there is one.
 * @param {number[]} [years] - newest first
 * @returns {string}
 */
export function renderYearLink(years = reviewYears()) {
  return years.length
    ? `<li><a class="link" href="${yearPath(years[0])}">${years[0]} in review</a></li>`
    : '';
}

/** @returns {string} */
export function renderFooter() {
  const yearLink = renderYearLink();
  return `<footer class="site-footer">
      <div class="wrap site-footer__inner">
        <p class="site-footer__note">${AUTHOR} &middot; <a class="link" href="/">andernet.dev</a></p>
        <ul class="site-footer__links">
          <li>
            <span class="site-footer__views" data-edge-widget hidden>
              <a class="link" href="/status/" data-edge-receipt></a>
              <span data-presence hidden></span>
            </span>
          </li>
          <li><a class="link" href="/status/">Status</a></li>${yearLink ? `\n          ${yearLink}` : ''}
          <li><a class="link" href="/#projects">All projects</a></li>
          <li>
            <a class="link" href="https://github.com/and3rn3t/and3rn3t" target="_blank" rel="noopener noreferrer">Source</a>
          </li>
          <li><a class="link" href="/radar/">Tech radar</a></li>
          <li><a class="link" href="/changelog/">Changelog</a></li>
          <li><a class="link" href="/feed.xml">RSS</a></li>
        </ul>
      </div>
    </footer>`;
}

/** Everything a generated page needs to run: the theme toggle, and the analytics beacon. */
export const PAGE_SCRIPTS = `<script type="module" src="/modules/post-page.js"></script>
    <script
      defer
      src="https://static.cloudflareinsights.com/beacon.min.js"
      data-cf-beacon='{"token": "${CF_BEACON_TOKEN}"}'
    ></script>`;
