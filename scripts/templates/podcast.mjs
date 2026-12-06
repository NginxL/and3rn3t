/**
 * Listening to the writing (#456): the player on a post page, and the podcast feed of every post
 * with a reading, /posts/podcast.xml. Both read audio/posts/manifest.json, which
 * scripts/render-post-audio.mjs writes; a post with no reading yet has no player and no episode.
 */

import { escapeHtml } from '../../modules/utils/html.js';
import { AUTHOR, SITE } from './chrome.mjs';

const esc = escapeHtml;

export const PODCAST_PATH = '/posts/podcast.xml';
export const PODCAST_IMAGE = '/icons/podcast-1400.png';
/** The public address the RSS feed already lists; podcast directories want an owner email. */
const OWNER_EMAIL = 'and3rn3t@icloud.com';

/** @param {string} slug */
export const audioPath = slug => `/audio/posts/${slug}.mp3`;

/** 125 seconds as "2 min"; anything under a minute as "1 min". */
const listenMinutes = seconds => `${Math.max(1, Math.round(seconds / 60))} min`;

/** 125 seconds as "00:02:05", the itunes:duration form. */
export function duration(seconds) {
  const pad = n => String(n).padStart(2, '0');
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
}

/**
 * The player under a post's title. `preload="none"`: the page loads nothing until play.
 * @param {{ slug: string, title: string }} post
 * @param {{ seconds: number } | undefined} audio - the post's manifest entry
 * @returns {string} the HTML, or '' when the post has no reading
 */
export function renderListen(post, audio) {
  if (!audio) return '';
  return `
          <figure class="post-listen">
            <figcaption>
              Listen &middot; ${listenMinutes(audio.seconds)} &middot; a generated reading, not my voice &middot;
              <a class="link" href="${PODCAST_PATH}">podcast feed</a>
            </figcaption>
            <audio controls preload="none" src="${audioPath(post.slug)}" aria-label="Listen to ${esc(post.title)}"></audio>
          </figure>`;
}

const xml = value =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const rfc822 = date => new Date(`${date}T00:00:00Z`).toUTCString().replace('GMT', '+0000');

/**
 * @param {{ slug: string, title: string, summary: string, date: string }[]} posts - newest first
 * @param {Record<string, { bytes: number, seconds: number }>} manifest
 * @returns {string} an RSS 2.0 podcast feed of the posts that have a reading
 */
export function renderPodcastFeed(posts, manifest) {
  const episodes = posts.filter(post => manifest[post.slug]);
  const updated = episodes[0] ? rfc822(episodes[0].date) : rfc822('1970-01-01');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>${xml(`${AUTHOR}, read aloud`)}</title>
    <link>${SITE}/#writing</link>
    <atom:link href="${SITE}${PODCAST_PATH}" rel="self" type="application/rss+xml"/>
    <description>Generated readings of the posts on andernet.dev: health tech, IoT, data engineering and how the site itself is built. The voice is text-to-speech, not mine; each episode links to the post.</description>
    <language>en-us</language>
    <lastBuildDate>${updated}</lastBuildDate>
    <copyright>${xml(AUTHOR)}</copyright>
    <itunes:author>${xml(AUTHOR)}</itunes:author>
    <itunes:owner>
      <itunes:name>${xml(AUTHOR)}</itunes:name>
      <itunes:email>${OWNER_EMAIL}</itunes:email>
    </itunes:owner>
    <itunes:image href="${SITE}${PODCAST_IMAGE}"/>
    <image>
      <url>${SITE}${PODCAST_IMAGE}</url>
      <title>${xml(`${AUTHOR}, read aloud`)}</title>
      <link>${SITE}/#writing</link>
    </image>
    <itunes:category text="Technology"/>
    <itunes:explicit>false</itunes:explicit>
    <itunes:type>episodic</itunes:type>
    <podcast:locked>yes</podcast:locked>
${episodes
  .map(post => {
    const audio = manifest[post.slug];
    const url = `${SITE}/posts/${post.slug}/`;
    return `    <item>
      <title>${xml(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="false">${SITE}/posts/${post.slug}#audio</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${xml(`${post.summary} The full post, with its links: ${url}`)}</description>
      <enclosure url="${SITE}${audioPath(post.slug)}" length="${audio.bytes}" type="audio/mpeg"/>
      <itunes:duration>${duration(audio.seconds)}</itunes:duration>
      <itunes:explicit>false</itunes:explicit>
      <itunes:episodeType>full</itunes:episodeType>
    </item>`;
  })
  .join('\n')}
  </channel>
</rss>
`;
}
