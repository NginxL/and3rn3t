/**
 * Generate the site's pre-rendered content from its data files.
 *
 *   index.html               - the project cards, jobs, education, facts and post rows
 *                              are written between <!-- gen:NAME --> markers, so the page
 *                              reads fine before (or without) JavaScript
 *   projects/<slug>/index.html - one page per curated project: its write-up, at a URL that
 *                              can be shared and indexed (replaces the case-study modal)
 *   posts/<slug>/index.html  - one indexable page per post (own title, description,
 *                              canonical, Open Graph, BlogPosting JSON-LD)
 *   404.html                 - the not-found page, on the same head, nav and footer
 *   feed.xml                 - RSS feed (links and ids point at the post pages)
 *   sitemap.xml              - the "Blog Posts" block is rewritten; the rest is left alone
 *   llms.txt                 - the projects, posts and work history as a Markdown link list,
 *                              for language models and agents (https://llmstxt.org)
 *
 * Inputs: projects-data.json, experience-data.json, posts-data.json and, for which repos are
 * starred, github-data.json. Live numbers (stars, last push, stats) are NOT baked in: the
 * service worker's build id hashes every *.html file, so a page that changed daily would
 * evict every visitor's cache daily. The browser fills those in (modules/projects.js).
 *
 * Production serves raw source from GitHub Pages, so the output is committed. CI runs this
 * script and fails if it produces a diff (see quality.yml); the daily data workflow runs it
 * too, because a newly starred repo changes the project list.
 *
 * Usage: pnpm generate:site
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml } from '../modules/utils/html.js';
import { projectPages, projectView, selectProjects } from '../modules/utils/projects.js';
import { renderEducation, renderFacts, renderJobs } from './templates/experience.mjs';
import {
  AUTHOR,
  SITE,
  renderAnalyticsLoader,
  renderHeadBlocks,
  renderYearLink,
} from './templates/chrome.mjs';
import { renderCover } from './templates/cover.mjs';
import { postCardPath } from './og-pages.mjs';
import { renderLlmsTxt } from './templates/llms.mjs';
import { renderNotFoundPage } from './templates/not-found.mjs';
import { renderLabPage } from './templates/lab-page.mjs';
import { renderStatusPage } from './templates/status-page.mjs';
import { renderPostPage } from './templates/post-page.mjs';
import { renderProjectPage, shareImage } from './templates/project-page.mjs';
import { coverFiles, renderProjects, splitProjects } from './templates/projects.mjs';
import { renderPostRows } from './templates/writing.mjs';
import { renderYearPage } from './templates/year-page.mjs';
import { renderChangelogFeed, renderChangelogPage } from './templates/changelog-page.mjs';
import { renderPodcastFeed } from './templates/podcast.mjs';
import { renderRadarPage } from './templates/radar-page.mjs';
import { reviewYears, yearCardPath, yearPath } from './templates/years.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { posts } = JSON.parse(readFileSync(join(ROOT, 'posts-data.json'), 'utf8'));
// Newest first, whatever order the data file is in
posts.sort((a, b) => b.date.localeCompare(a.date));

const esc = escapeHtml;

const postUrl = post => `${SITE}/posts/${post.slug}/`;

const rfc822 = dateStr => new Date(`${dateStr}T00:00:00Z`).toUTCString().replace('GMT', '+0000');

// ── posts/<slug>/index.html and posts/podcast.xml ────────────────────────────
// The readings scripts/render-post-audio.mjs has made (#456); a post without one has no player
const audioManifestPath = join(ROOT, 'audio', 'posts', 'manifest.json');
const audioManifest = existsSync(audioManifestPath)
  ? JSON.parse(readFileSync(audioManifestPath, 'utf8'))
  : {};
rmSync(join(ROOT, 'posts'), { recursive: true, force: true });
posts.forEach((post, index) => {
  const dir = join(ROOT, 'posts', post.slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'index.html'),
    renderPostPage({
      post,
      newer: posts[index - 1],
      older: posts[index + 1],
      // The post's own card once generate:og has rendered it (scripts/og-pages.mjs)
      image: existsSync(join(ROOT, postCardPath(post.slug)))
        ? `${SITE}${postCardPath(post.slug)}`
        : undefined,
      audio: audioManifest[post.slug],
    })
  );
  console.log(`  wrote posts/${post.slug}/index.html`);
});
writeFileSync(join(ROOT, 'posts', 'podcast.xml'), renderPodcastFeed(posts, audioManifest));
console.log(
  `  wrote posts/podcast.xml (${posts.filter(p => audioManifest[p.slug]).length} episodes)`
);

// ── 404.html ─────────────────────────────────────────────────────────────────
writeFileSync(join(ROOT, '404.html'), renderNotFoundPage());
console.log('  wrote 404.html');

// ── status/index.html ────────────────────────────────────────────────────────
mkdirSync(join(ROOT, 'status'), { recursive: true });
writeFileSync(join(ROOT, 'status', 'index.html'), renderStatusPage());
console.log('  wrote status/index.html');

// ── lab/index.html ───────────────────────────────────────────────────────────
mkdirSync(join(ROOT, 'lab'), { recursive: true });
writeFileSync(
  join(ROOT, 'lab', 'index.html'),
  renderLabPage(JSON.parse(readFileSync(join(ROOT, 'lab-data.json'), 'utf8')).experiments)
);
console.log('  wrote lab/index.html');

// ── changelog/index.html and changelog/feed.xml (data/changelog.json, #451) ─────────────────
{
  const file = join(ROOT, 'data', 'changelog.json');
  const { entries } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { entries: [] };
  mkdirSync(join(ROOT, 'changelog'), { recursive: true });
  writeFileSync(join(ROOT, 'changelog', 'index.html'), renderChangelogPage(entries));
  writeFileSync(join(ROOT, 'changelog', 'feed.xml'), renderChangelogFeed(entries));
  console.log(`  wrote changelog/ (${entries.length} entries)`);
}

// ── radar/index.html (data/radar.json, #454) ─────────────────────────────────────────────────
{
  const file = join(ROOT, 'data', 'radar.json');
  const radar = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { asOf: '1970-01-01', repositories: 0, blips: [] };
  mkdirSync(join(ROOT, 'radar'), { recursive: true });
  writeFileSync(join(ROOT, 'radar', 'index.html'), renderRadarPage(radar));
  console.log(`  wrote radar/ (${radar.blips.length} entries)`);
}

// ── feed.xml ─────────────────────────────────────────────────────────────────
const feedItems = posts
  .map(
    post => `    <item>
      <title>${esc(post.title)}</title>
      <link>${postUrl(post)}</link>
      <guid isPermaLink="false">${SITE}/posts/${post.slug}</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${esc(post.summary)}</description>
${(post.tags ?? []).map(t => `      <category>${esc(t)}</category>`).join('\n')}
      <content:encoded><![CDATA[
        ${post.content.replaceAll(']]>', ']]]]><![CDATA[>')}
      ]]></content:encoded>
    </item>
`
  )
  .join('\n');

writeFileSync(
  join(ROOT, 'feed.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${AUTHOR} — Writing</title>
    <link>${SITE}/#writing</link>
    <description>Technical posts on health tech, IoT, data engineering, and whatever else captures my attention.</description>
    <language>en-us</language>
    <lastBuildDate>${rfc822(posts[0].date)}</lastBuildDate>
    <managingEditor>and3rn3t@icloud.com (${AUTHOR})</managingEditor>
    <webMaster>and3rn3t@icloud.com (${AUTHOR})</webMaster>
    <atom:link href="${SITE}/feed.xml" rel="self" type="application/rss+xml"/>
    <image>
      <url>${SITE}/icons/icon-192x192.png</url>
      <title>${AUTHOR}</title>
      <link>${SITE}</link>
    </image>

${feedItems}  </channel>
</rss>
`
);
console.log('  wrote feed.xml');

// ── sitemap.xml (only the "Blog Posts" block) ───────────────────────────────
const sitemapPath = join(ROOT, 'sitemap.xml');
const sitemap = readFileSync(sitemapPath, 'utf8');
const start = '  <!-- Blog Posts -->\n';
const end = '  <!-- Offline Page (for PWA) -->';
const from = sitemap.indexOf(start);
const to = sitemap.indexOf(end);
if (from === -1 || to === -1 || to < from) {
  throw new Error('sitemap.xml is missing the "Blog Posts" / "Offline Page" markers');
}
const urls = posts
  .map(
    post => `  <url>
    <loc>${postUrl(post)}</loc>
    <lastmod>${post.date}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
`
  )
  .join('\n');
writeFileSync(sitemapPath, `${sitemap.slice(0, from)}${start}${urls}\n${sitemap.slice(to)}`);
console.log('  wrote sitemap.xml');

// ── index.html (pre-rendered sections) ───────────────────────────────────────
const readJson = file => JSON.parse(readFileSync(join(ROOT, file), 'utf8'));

/**
 * Replace what sits between `<!-- gen:NAME -->` and `<!-- /gen:NAME -->`, keeping the markers
 * (and their indentation) so the next run finds them again.
 */
function fillBlock(html, name, content) {
  const open = `<!-- gen:${name} -->`;
  const close = `<!-- /gen:${name} -->`;
  const from = html.indexOf(open);
  const to = html.indexOf(close);
  if (from === -1 || to === -1 || to < from) {
    throw new Error(`index.html is missing the ${open} / ${close} markers`);
  }
  const indent = html.slice(html.lastIndexOf('\n', from) + 1, from);
  // An empty block keeps its two markers on adjacent lines, the way Prettier leaves them
  const body = content ? `${indent}${content}\n` : '';
  return `${html.slice(0, from)}${open}\n${body}${indent}${close}${html.slice(to + close.length)}`;
}

const projectsData = readJson('projects-data.json');
const experienceData = readJson('experience-data.json');
const githubData = readJson('github-data.json');

const views = selectProjects(
  projectsData,
  githubData.repositories,
  githubData.selfStarredRepoNames
).map(({ repo, metadata }) => projectView(repo, metadata));
const { lead, cards, more, counts } = renderProjects(views);

// ── projects/<slug>/index.html (every curated project with a write-up) ───────────────────────
// In pager order (projectPages): the home page's projects first, then the rest of the curated file
const pageViews = projectPages(projectsData, githubData);

const slugs = pageViews.map(view => view.pageSlug);
if (new Set(slugs).size !== slugs.length) {
  throw new Error(`Two projects share a page slug: ${slugs.join(', ')}`);
}

rmSync(join(ROOT, 'projects'), { recursive: true, force: true });
pageViews.forEach((view, index) => {
  const dir = join(ROOT, 'projects', view.pageSlug);
  mkdirSync(dir, { recursive: true });
  const image = shareImage(view, path => existsSync(join(ROOT, path)));
  writeFileSync(
    join(dir, 'index.html'),
    renderProjectPage({
      view,
      prev: pageViews[index - 1] ?? null,
      next: pageViews[index + 1] ?? null,
      image,
    })
  );
});
console.log(`  wrote ${pageViews.length} project pages`);

// ── year/<yyyy>/index.html (one per data/years/<yyyy>.json, #448) ─────────────────────────────
const years = reviewYears(ROOT);
{
  const projectPagePaths = new Map(pageViews.map(view => [view.slug.toLowerCase(), view.pageUrl]));
  rmSync(join(ROOT, 'year'), { recursive: true, force: true });
  for (const year of years) {
    const review = JSON.parse(readFileSync(join(ROOT, 'data', 'years', `${year}.json`), 'utf8'));
    const dir = join(ROOT, 'year', String(year));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'index.html'),
      renderYearPage({
        review,
        projectPages: projectPagePaths,
        years,
        // The year's own card once generate:og has rendered it
        image: existsSync(join(ROOT, yearCardPath(year)))
          ? `${SITE}${yearCardPath(year)}`
          : undefined,
      })
    );
  }
  console.log(`  wrote ${years.length} year pages`);
}

// The sitemap's "Project Pages" block, with the year pages after it
{
  const sitemap = readFileSync(join(ROOT, 'sitemap.xml'), 'utf8');
  const from = sitemap.indexOf('  <!-- Project Pages -->\n');
  const to = sitemap.indexOf('  <!-- Blog Posts -->');
  if (from === -1 || to === -1 || to < from) {
    throw new Error('sitemap.xml is missing the "Project Pages" / "Blog Posts" markers');
  }
  const entries = pageViews
    .map(
      view => `  <url>
    <loc>${SITE}${view.pageUrl}</loc>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
`
    )
    .join('\n');
  const yearEntries = years
    .map(
      year => `  <url>
    <loc>${SITE}${yearPath(year)}</loc>
    <changefreq>yearly</changefreq>
    <priority>0.6</priority>
  </url>
`
    )
    .join('\n');
  const heading = '  <!-- Project Pages -->\n';
  const yearBlock = years.length ? `  <!-- Year in Review -->\n${yearEntries}\n` : '';
  writeFileSync(
    join(ROOT, 'sitemap.xml'),
    `${sitemap.slice(0, from)}${heading}${entries}\n${yearBlock}${sitemap.slice(to)}`
  );
}

// ── llms.txt (the site, described for language models) ───────────────────────────────────────
writeFileSync(
  join(ROOT, 'llms.txt'),
  renderLlmsTxt({
    projects: pageViews,
    posts,
    experience: experienceData.experience,
    education: experienceData.education,
  })
);
console.log('  wrote llms.txt');

const indexPath = join(ROOT, 'index.html');
let index = readFileSync(indexPath, 'utf8');
index = fillBlock(index, 'head', renderHeadBlocks());
index = fillBlock(index, 'analytics', renderAnalyticsLoader());
index = fillBlock(index, 'lead', lead);
index = fillBlock(index, 'projects', cards);
index = fillBlock(index, 'more', more);
index = fillBlock(index, 'facts', renderFacts(experienceData.experience));
index = fillBlock(index, 'experience', renderJobs(experienceData.experience));
index = fillBlock(index, 'education', renderEducation(experienceData.education));
index = fillBlock(index, 'writing', renderPostRows(posts));
index = fillBlock(index, 'year', renderYearLink(years));
writeFileSync(indexPath, index);
console.log(
  `  wrote index.html (${counts.lead} lead, ${counts.cards} cards, ${counts.more} in the list, ` +
    `${posts.length} posts)`
);

// ── images/projects/<name>-cover-*.svg (every card without a screenshot; see coverFiles) ───────
const coverDir = join(ROOT, 'images', 'projects');
mkdirSync(coverDir, { recursive: true });
const covers = new Set();
for (const { file, name, scheme } of coverFiles(splitProjects(views).grid, pageViews)) {
  writeFileSync(join(coverDir, file), renderCover(name, scheme));
  covers.add(file);
}
// A project that gained a screenshot, or is no longer a card, no longer needs its cover
for (const file of readdirSync(coverDir)) {
  if (/-cover-(light|dark)\.svg$/.test(file) && !covers.has(file)) rmSync(join(coverDir, file));
}
console.log(`  wrote ${covers.size} cover images`);
