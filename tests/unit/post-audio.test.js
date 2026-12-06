/**
 * Listening to the writing (#456): what a reading says (scripts/render-post-audio.mjs), when a
 * post is read again, and the player and podcast feed (scripts/templates/podcast.mjs).
 */
import { describe, expect, it } from 'vitest';

import {
    BIT_RATE,
    audioSeconds,
    chunkText,
    planAudio,
    speechHash,
    speechParagraphs,
} from '../../scripts/render-post-audio.mjs';
import { duration, renderListen, renderPodcastFeed } from '../../scripts/templates/podcast.mjs';
import { renderPostPage } from '../../scripts/templates/post-page.mjs';

const post = (extra = {}) => ({
    slug: 'a-post',
    title: 'A <em>post</em> &amp; more',
    summary: 'What it is about.',
    date: '2026-12-06',
    tags: [],
    content:
        '<p>First <code>/mcp</code> &lt;tag&gt; line.</p><h3>Heading</h3><ul><li>One</li><li>Two!</li></ul>' +
        '<pre><code>const x = 1;</code></pre><table><tr><td>1</td></tr></table>',
    ...extra,
});

describe('speechParagraphs', () => {
    it('reads the title, says it is generated, and reads the text without markup', () => {
        const paragraphs = speechParagraphs(post());
        expect(paragraphs[0]).toBe('A post & more.');
        expect(paragraphs[1]).toBe(
            'A generated reading of a post by Matthew Anderson, published on 6 December 2026.'
        );
        expect(paragraphs).toContain('First /mcp <tag> line.');
        expect(paragraphs).toContain('Heading.');
        expect(paragraphs).toContain('Two!');
        expect(paragraphs.at(-1)).toMatch(/^That is the end of the post\./);
    });

    it('does not read code blocks or tables out, but says they are there', () => {
        const text = speechParagraphs(post()).join(' ');
        expect(text).not.toContain('const x');
        expect(text).toContain('A code sample is on the page here.');
        expect(text).toContain('A table is on the page here.');
    });
});

describe('chunkText', () => {
    it('packs paragraphs into requests under the limit, in order', () => {
        const chunks = chunkText(['a'.repeat(50), 'b'.repeat(50), 'c'.repeat(50)], 110);
        expect(chunks).toEqual([`${'a'.repeat(50)}\n\n${'b'.repeat(50)}`, 'c'.repeat(50)]);
    });

    it('splits a long paragraph between sentences', () => {
        const long = 'One two three. Four five six. Seven eight nine.';
        const chunks = chunkText([long], 32);
        expect(chunks).toEqual(['One two three. Four five six.', 'Seven eight nine.']);
        chunks.forEach(chunk => expect(chunk.length).toBeLessThanOrEqual(32));
    });
});

describe('planAudio', () => {
    const hashOf = p => speechHash(speechParagraphs(p));

    it('reads a post that is new, changed, or missing its file, and removes a post that is gone', () => {
        const same = post({ slug: 'same' });
        const changed = post({ slug: 'changed' });
        const missing = post({ slug: 'missing' });
        const manifest = {
            same: { hash: hashOf(same) },
            changed: { hash: 'old' },
            missing: { hash: hashOf(missing) },
            gone: { hash: 'x' },
        };
        const { read, remove } = planAudio(
            [same, changed, missing, post({ slug: 'new' })],
            manifest,
            slug => slug !== 'missing'
        );
        expect(read.map(r => r.post.slug)).toEqual(['changed', 'missing', 'new']);
        expect(remove).toEqual(['gone']);
    });

    it('does not read a post again for a change that is not in its words', () => {
        const before = post();
        expect(hashOf({ ...before, tags: ['new'], summary: 'Changed summary' })).toBe(
            hashOf(before)
        );
        expect(hashOf({ ...before, content: `${before.content}<p>More.</p>` })).not.toBe(
            hashOf(before)
        );
    });

    it('works out the length from the size at the fixed bitrate', () => {
        expect(audioSeconds((BIT_RATE / 8) * 125)).toBe(125);
    });
});

describe('the player and the feed', () => {
    const manifest = { 'a-post': { hash: 'h', bytes: 1_200_000, seconds: 125 } };

    it('shows a player only for a post with a reading, loading nothing until play', () => {
        expect(renderListen(post(), undefined)).toBe('');
        const html = renderListen(post(), manifest['a-post']);
        expect(html).toContain('<audio controls preload="none" src="/audio/posts/a-post.mp3"');
        expect(html).toContain('2 min');
        expect(html).toContain('a generated reading, not my voice');
        expect(html).toContain('href="/posts/podcast.xml"');
        expect(renderPostPage({ post: post(), audio: manifest['a-post'] })).toContain(
            'class="post-listen"'
        );
        expect(renderPostPage({ post: post() })).not.toContain('class="post-listen"');
        // Its styles come only with a reading, so article.css stays as it is
        expect(renderPostPage({ post: post(), audio: manifest['a-post'] })).toContain(
            '<link rel="stylesheet" href="/styles/listen.css" />'
        );
        expect(renderPostPage({ post: post() })).not.toContain('listen.css');
    });

    it('formats itunes:duration', () => {
        expect(duration(125)).toBe('00:02:05');
        expect(duration(3725)).toBe('01:02:05');
    });

    it('lists only the posts with a reading, each with its enclosure', () => {
        const feed = renderPodcastFeed([post(), post({ slug: 'no-audio' })], manifest);
        expect(feed).toContain('xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"');
        expect(feed).toContain(
            '<enclosure url="https://andernet.dev/audio/posts/a-post.mp3" length="1200000" type="audio/mpeg"/>'
        );
        expect(feed).toContain('<itunes:duration>00:02:05</itunes:duration>');
        expect(feed).toContain(
            '<itunes:image href="https://andernet.dev/icons/podcast-1400.png"/>'
        );
        expect(feed).toContain('<title>A &lt;em&gt;post&lt;/em&gt; &amp;amp; more</title>');
        expect(feed).not.toContain('no-audio');
        expect(feed.match(/<item>/g)).toHaveLength(1);
    });
});
