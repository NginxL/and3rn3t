/**
 * The inline blocks of the <head> have one source (renderHeadBlocks and renderAnalyticsLoader in
 * scripts/templates/chrome.mjs), so every page carries the same text and the policy one hash
 * each (#403).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    CF_BEACON_TOKEN,
    renderAnalyticsLoader,
    renderHeadBlocks,
} from '../../scripts/templates/chrome.mjs';
import { inlineBlocks } from '../../scripts/zone-headers.mjs';

const read = file => readFileSync(file, 'utf8');
const region = (html, name) => {
    const match = new RegExp(
        `<!-- gen:${name} -->\\n\\s*([\\s\\S]*?)\\n\\s*<!-- /gen:${name} -->`
    ).exec(html);
    return match?.[1];
};
const headOf = html => html.slice(0, html.indexOf('</head>'));

describe('the shared head', () => {
    const index = read('index.html');

    it('is what index.html carries in its gen:head and gen:analytics regions', () => {
        expect(region(index, 'head')).toBe(renderHeadBlocks());
        expect(region(index, 'analytics')).toBe(renderAnalyticsLoader());
    });

    it.each([
        'projects/health/index.html',
        'posts/how-this-site-works/index.html',
        'status/index.html',
        'lab/index.html',
        '404.html',
    ])('gives %s the same inline blocks as the home page, byte for byte', file => {
        const shared = inlineBlocks(renderHeadBlocks());
        const page = inlineBlocks(headOf(read(file)));
        for (const style of shared.styles) expect(page.styles).toContain(style);
        for (const script of shared.scripts) expect(page.scripts).toContain(script);
    });

    it('keeps the analytics token in one place', () => {
        expect(renderAnalyticsLoader()).toContain(CF_BEACON_TOKEN);
        const pages = [index, read('posts/how-this-site-works/index.html')];
        for (const html of pages) expect(html.split(CF_BEACON_TOKEN)).toHaveLength(2);
    });
});
