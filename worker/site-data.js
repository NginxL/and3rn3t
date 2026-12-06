/**
 * The portfolio's own content, as the MCP tools read it.
 *
 * The data is not bundled into the Worker: it is read from the files the site publishes
 * (projects-data.json, posts-data.json, experience-data.json, repo-health.json). In production
 * that is the Worker's own static assets (the ASSETS binding), which are deployed with it. Not
 * fetch(): a request for andernet.dev made from the Worker's own route skips the Worker and goes
 * to the origin behind it, which since the move to Static Assets (#414) is the frozen GitHub
 * Pages copy. Without the binding (tests, or SITE_ORIGIN set for a preview) it fetches over the
 * network, cached for five minutes at the edge.
 *
 * Workers-compatible: standard fetch only.
 */

import { projectView } from '../modules/utils/projects.js';

export const SITE_ORIGIN = 'https://andernet.dev';
export const SITE_HOST = new URL(SITE_ORIGIN).host;
const CACHE_SECONDS = 300;

/**
 * @param {string} path - a published file, e.g. "/posts-data.json"
 * @param {{ SITE_ORIGIN?: string, ASSETS?: { fetch: typeof fetch } } | undefined} env - ASSETS is
 *   the Worker's own static assets; SITE_ORIGIN lets a test or a preview point elsewhere
 * @returns {Promise<any>} the parsed JSON
 */
export async function loadJson(path, env) {
    const origin = env?.SITE_ORIGIN ?? SITE_ORIGIN;
    const response =
        env?.ASSETS && !env.SITE_ORIGIN
            ? await env.ASSETS.fetch(new Request(`${SITE_ORIGIN}${path}`))
            : await fetch(`${origin}${path}`, {
                  cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
              });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
}

/** @returns {Promise<{ experience: object[], education: object[] }>} */
export const loadExperience = env => loadJson('/experience-data.json', env);

/** @returns {Promise<object[]>} the posts, newest first */
export async function loadPosts(env) {
    const { posts } = await loadJson('/posts-data.json', env);
    return [...posts].sort((a, b) => b.date.localeCompare(a.date));
}

/** The changelog's entries, newest first (data/changelog.json, #451). */
export async function loadChangelog(env) {
    const { entries } = await loadJson('/data/changelog.json', env);
    return entries;
}

/** The tech radar (data/radar.json, #454): { asOf, repositories, blips }. */
export const loadRadar = env => loadJson('/data/radar.json', env);

/**
 * Every curated project, in the order the data file lists them, in the shape the pages use.
 * @returns {Promise<{ metadata: object, view: ReturnType<typeof projectView> }[]>}
 */
export async function loadProjects(env) {
    const { projects } = await loadJson('/projects-data.json', env);
    return projects.map(metadata => ({ metadata, view: projectView(null, metadata) }));
}

/**
 * Each repository's health (#449: CI on the latest commit, latest release, last push), keyed by
 * lowercase repository name. The daily data workflow writes the file; a failed load is an empty
 * map, so a project tool still answers, just without health.
 * @returns {Promise<Map<string, object>>}
 */
export async function loadRepoHealth(env) {
    try {
        const { repos } = await loadJson('/repo-health.json', env);
        return new Map(Object.entries(repos ?? {}).map(([name, h]) => [name.toLowerCase(), h]));
    } catch {
        return new Map();
    }
}

/** The address of a project's page on the site, or its GitHub repository when it has no page. */
export function projectUrl(view) {
    return view.pageUrl ? `${SITE_ORIGIN}${view.pageUrl}` : view.htmlUrl;
}

/**
 * Remove every tag. One pass is not enough: stripping "<b>" from "<scr<b>ipt>" can leave a
 * new tag behind, so repeat until nothing changes.
 */
function stripTags(html) {
    let previous;
    let text = html;
    do {
        previous = text;
        text = text.replaceAll(/<[^>]+>/g, '');
    } while (text !== previous);
    return text;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/**
 * A post's HTML as plain text with the structure kept: blank lines between blocks, "- " for
 * list items, "## " for headings, fences for code. Not a general converter: it only has to
 * read what scripts/templates produce from posts-data.json.
 * @param {string} html
 * @returns {string}
 */
export function htmlToText(html) {
    const structured = html
        .replaceAll(
            /<pre[^>]*>([\s\S]*?)<\/pre>/g,
            (_match, code) => `\n\n\`\`\`\n${code}\n\`\`\`\n\n`
        )
        .replaceAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g, '\n\n## $1\n\n')
        .replaceAll(/<li[^>]*>/g, '\n- ')
        .replaceAll(/<\/(p|ul|ol|blockquote|div|table)>/g, '\n\n')
        .replaceAll(/<br\s*\/?>/g, '\n')
        // Either quote style: the posts' own anchors use single quotes
        .replaceAll(/<a\s[^>]*?href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/g, '$3 ($2)');
    // Tags first, entities after: "&lt;b&gt;" in a post is text about a tag, and stays text
    return stripTags(structured)
        .replaceAll(/&(amp|lt|gt|quot|#39);/g, entity => ENTITIES[entity])
        .replaceAll(/[ \t]+\n/g, '\n')
        .replaceAll(/\n{3,}/g, '\n\n')
        .trim();
}
