/**
 * Listen to a post (#456): a generated reading of each post, as audio/posts/<slug>.mp3, made with
 * Workers AI text-to-speech at build time. Nothing runs when a visitor plays it.
 *
 * Each post is read only when its words change: audio/posts/manifest.json keeps a hash of the
 * text read (with the model and voice), and the byte size and length of each file, which the post
 * page and the podcast feed (posts/podcast.xml) read. A post that is gone loses its audio.
 *
 * What is read: the title, a line saying this is a generated reading, then the post's headings,
 * paragraphs and list items. A code block or a table is not read out; the reading says one is on
 * the page.
 *
 * Needs CLOUDFLARE_ACCOUNT_ID and WORKERS_AI_TOKEN (a token with Workers AI access only). With no
 * token it does nothing and says so, so the daily workflow can run it before the secret exists.
 *
 * Usage: node scripts/render-post-audio.mjs [--dry-run]
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const AUDIO_DIR = join(ROOT, 'audio', 'posts');
export const MANIFEST_FILE = join(AUDIO_DIR, 'manifest.json');

export const MODEL = '@cf/deepgram/aura-2-en';
export const VOICE = 'orion';
/** Constant bitrate, so a file's length in seconds is its size over the rate. */
export const BIT_RATE = 48_000;
/** Deepgram reads at most 2,000 characters a request; stay clear of it. */
export const CHUNK_LIMIT = 1_800;
const AUTHOR = 'Matthew Anderson';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = text =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match);

/** An HTML fragment without its tags, removed until none is left (`<<b>p>` leaves no `<p>`). */
function stripTags(html) {
  let text = html;
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^<>]*>/g, '');
  } while (text !== previous);
  return text;
}

/**
 * Text of an HTML fragment: tags dropped, entities decoded, white space collapsed. The result is
 * spoken, never put in a page, so a decoded `&lt;` may stay a `<`.
 */
const plain = html => decode(stripTags(html)).replace(/\s+/g, ' ').trim();

/** A sentence ends with a stop, so a heading or list item does not run into what follows. */
const sentence = text => (/[.!?:]$/.test(text) ? text : `${text}.`);

const LONG_DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * The words read for a post, as paragraphs.
 * @param {{ title: string, date: string, content: string }} post
 * @returns {string[]}
 */
export function speechParagraphs(post) {
  const body = post.content
    .replace(/<pre[\s\S]*?<\/pre>/gi, '\n<p>A code sample is on the page here.</p>\n')
    .replace(/<table[\s\S]*?<\/table>/gi, '\n<p>A table is on the page here.</p>\n')
    .replace(/<figure[\s\S]*?<\/figure>/gi, '');
  const blocks = [...body.matchAll(/<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map(([, , inner]) => plain(inner))
    .filter(Boolean)
    .map(sentence);
  const date = LONG_DATE.format(new Date(`${post.date}T00:00:00Z`));
  return [
    sentence(plain(post.title)),
    `A generated reading of a post by ${AUTHOR}, published on ${date}.`,
    ...blocks,
    'That is the end of the post. The full text, with its links, is at andernet.dev.',
  ];
}

/**
 * Paragraphs packed into requests of at most `limit` characters. A paragraph longer than that is
 * split between sentences.
 * @param {string[]} paragraphs
 * @returns {string[]}
 */
export function chunkText(paragraphs, limit = CHUNK_LIMIT) {
  const pieces = paragraphs.flatMap(paragraph => {
    if (paragraph.length <= limit) return [paragraph];
    const sentences = paragraph.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [paragraph];
    const parts = [];
    let part = '';
    for (const piece of sentences) {
      if (part && (part + piece).length > limit) {
        parts.push(part.trim());
        part = '';
      }
      part += piece;
    }
    if (part.trim()) parts.push(part.trim());
    return parts;
  });
  const chunks = [];
  let chunk = '';
  for (const piece of pieces) {
    if (chunk && chunk.length + 2 + piece.length > limit) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk = chunk ? `${chunk}\n\n${piece}` : piece;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

/** What decides whether a post is read again: its words, the model and the voice. */
export const speechHash = paragraphs =>
  createHash('sha256')
    .update(JSON.stringify({ model: MODEL, voice: VOICE, bitRate: BIT_RATE, paragraphs }))
    .digest('hex')
    .slice(0, 16);

/** Seconds of audio in `bytes` at BIT_RATE. */
export const audioSeconds = bytes => Math.round((bytes * 8) / BIT_RATE);

/**
 * Which posts to read, and which files to delete.
 * @param {{ slug: string }[]} posts
 * @param {Record<string, { hash: string }>} manifest
 * @param {(slug: string) => boolean} hasFile
 */
export function planAudio(posts, manifest, hasFile) {
  const read = posts
    .map(post => ({ post, hash: speechHash(speechParagraphs(post)) }))
    .filter(({ post, hash }) => manifest[post.slug]?.hash !== hash || !hasFile(post.slug));
  const live = new Set(posts.map(post => post.slug));
  const remove = Object.keys(manifest).filter(slug => !live.has(slug));
  return { read, remove };
}

async function speak(text, { account, token }) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${MODEL}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, speaker: VOICE, encoding: 'mp3', bit_rate: BIT_RATE }),
    }
  );
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || !type.startsWith('audio/')) {
    throw new Error(
      `Workers AI ${MODEL} failed (${response.status}): ${(await response.text()).slice(0, 300)}`
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

/** The manifest, or an empty one. */
export const readManifest = () =>
  existsSync(MANIFEST_FILE) ? JSON.parse(readFileSync(MANIFEST_FILE, 'utf8')) : {};

/** The manifest, sorted by slug so it diffs cleanly. */
function writeManifest(manifest) {
  const sorted = Object.fromEntries(
    Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b))
  );
  writeFileSync(MANIFEST_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.WORKERS_AI_TOKEN;
  const { posts } = JSON.parse(readFileSync(join(ROOT, 'posts-data.json'), 'utf8'));
  const manifest = readManifest();
  const { read, remove } = planAudio(posts, manifest, slug =>
    existsSync(join(AUDIO_DIR, `${slug}.mp3`))
  );

  const characters = read.reduce(
    (sum, { post }) => sum + speechParagraphs(post).join('\n\n').length,
    0
  );
  console.log(
    `render-post-audio: ${read.length} to read (${characters} characters), ${remove.length} to remove`
  );
  if (dryRun) {
    read.forEach(({ post }) => console.log(`  would read ${post.slug}`));
    return;
  }
  if (read.length && (!account || !token)) {
    console.log(
      '  no CLOUDFLARE_ACCOUNT_ID or WORKERS_AI_TOKEN: skipping (the posts keep their old audio, if any)'
    );
    return;
  }

  mkdirSync(AUDIO_DIR, { recursive: true });
  for (const slug of remove) {
    rmSync(join(AUDIO_DIR, `${slug}.mp3`), { force: true });
    delete manifest[slug];
    console.log(`  removed ${slug}`);
  }
  for (const { post, hash } of read) {
    const chunks = chunkText(speechParagraphs(post));
    const parts = [];
    for (const chunk of chunks) parts.push(await speak(chunk, { account, token }));
    // MP3 is a run of frames, so one reading is its parts end to end
    const audio = Buffer.concat(parts);
    writeFileSync(join(AUDIO_DIR, `${post.slug}.mp3`), audio);
    manifest[post.slug] = { hash, bytes: audio.length, seconds: audioSeconds(audio.length) };
    // Saved after each post, so a run cut short keeps what it has read
    writeManifest(manifest);
    console.log(
      `  read ${post.slug}: ${chunks.length} requests, ${audio.length} bytes, ${manifest[post.slug].seconds} s`
    );
  }
  // Stray files the manifest does not know (a rename by hand) go too
  for (const file of readdirSync(AUDIO_DIR)) {
    if (file.endsWith('.mp3') && !manifest[file.slice(0, -4)]) rmSync(join(AUDIO_DIR, file));
  }
  writeManifest(manifest);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
