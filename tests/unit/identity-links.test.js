import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
const document = new JSDOM(html).window.document;
const profiles = ['https://github.com/and3rn3t', 'https://linkedin.com/in/and3rn3t'];

describe('identity verification links', () => {
    it.each(profiles)('marks every %s profile link as rel="me"', profile => {
        const links = [...document.querySelectorAll('a[href]')].filter(
            link => link.getAttribute('href') === profile
        );

        expect(links.length).toBeGreaterThan(0);
        for (const link of links) {
            expect((link.getAttribute('rel') || '').split(/\s+/)).toContain('me');
        }
    });

    it('lists the same profiles in Person JSON-LD sameAs', () => {
        const blocks = [...document.querySelectorAll('script[type="application/ld+json"]')].map(
            script => JSON.parse(script.textContent)
        );
        const people = blocks.flatMap(block => block['@graph'] || [block]);
        const person = people.find(node => node['@type'] === 'Person');

        expect(person).toBeDefined();
        expect(person.sameAs).toEqual(expect.arrayContaining(profiles));
    });
});
