import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// jsdom replaces URL, so build the path with join rather than fileURLToPath(new URL(...))
const dir = join(import.meta.dirname, '..', '..', '.github', 'workflows');
const workflows = readdirSync(dir)
    .filter(file => file.endsWith('.yml'))
    .map(file => ({ file, text: readFileSync(join(dir, file), 'utf8') }));

/** The text of a top-level key's block, or ''. */
const block = (text, key) =>
    text.match(new RegExp(`^${key}:\\n((?:[ #].*\\n|\\n)*)`, 'm'))?.[1] ?? '';
/** A trigger listed under `on:` ("pull_request" does not match "pull_request_review"). */
const triggers = (text, name) => new RegExp(`^ {2}${name}:`, 'm').test(block(text, 'on'));
const concurrency = text => block(text, 'concurrency');

// A run for an old commit of a pull request is wasted minutes. Cancelling must stay limited to
// pull requests: a cancelled scan of a commit on main, or a cancelled scheduled run, is lost.
describe('workflow concurrency', () => {
    const onPullRequest = workflows.filter(({ text }) => triggers(text, 'pull_request'));

    it('finds the pull request workflows', () => {
        expect(onPullRequest.length).toBeGreaterThan(5);
    });

    it.each(onPullRequest.map(({ file, text }) => [file, text]))(
        '%s cancels a superseded pull request run',
        (_file, text) => {
            const group = concurrency(text);
            expect(group, 'no concurrency block').not.toBe('');
            expect(group).toContain('cancel-in-progress');
        }
    );

    it.each(
        onPullRequest
            .filter(({ text }) => triggers(text, 'push') || triggers(text, 'schedule'))
            .map(({ file, text }) => [file, text])
    )('%s never cancels a push to main or a scheduled run', (_file, text) => {
        const group = concurrency(text);
        // Cancelling only when the event is a pull request ...
        expect(group).toMatch(
            /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/
        );
        // ... and a group per commit outside one, so a newer run cannot replace a waiting one
        expect(group).toContain('github.event.pull_request.number || github.sha');
    });

    it('never cancels unconditionally in a workflow that also runs on push or schedule', () => {
        for (const { file, text } of workflows) {
            if (!triggers(text, 'push') && !triggers(text, 'schedule')) continue;
            expect(concurrency(text), file).not.toMatch(/cancel-in-progress: true/);
        }
    });
});
