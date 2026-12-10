import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import registerExtension from '../index.mjs';
import { fetchYoutubeTranscript } from '../lib/youtube.mjs';

const videoId = 'AbCdef012-_';
const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
const vttTrack = [{ ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=fixture' }];
const captions = [
  'WEBVTT',
  '',
  '00:00:01.000 --> 00:00:03.000',
  '<c>Hello &amp; welcome.</c>',
  '',
  '00:00:03.000 --> 00:00:05.000',
  'Hello &amp; welcome.',
  'Second line.',
  '',
].join('\n');

const fakeYtDlp = String.raw`#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
const { metadata, captions } = JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'));
appendFileSync(new URL('./calls.jsonl', import.meta.url), JSON.stringify(args) + '\n');

if (args.includes('--dump-single-json')) {
  console.log(JSON.stringify(metadata));
} else if (args.includes('--load-info-json')) {
  const info = JSON.parse(readFileSync(value('--load-info-json'), 'utf8'));
  if (info.id !== metadata.id) throw new Error('Wrong video metadata');

  const manual = args.includes('--write-subs');
  const automatic = args.includes('--write-auto-subs');
  if (manual === automatic) throw new Error('Expected exactly one caption kind');
  const tracks = manual ? metadata.subtitles : metadata.automatic_captions;
  const pattern = RegExp(value('--sub-langs'));
  const languages = Object.keys(tracks).filter(language => pattern.test(language));
  if (languages.length !== 1) throw new Error('Expected exactly one caption language');
  const path = join(dirname(value('--output')), 'caption.' + languages[0] + '.vtt');
  writeFileSync(path, captions);
} else {
  throw new Error('Unexpected yt-dlp invocation');
}
`;

async function fixture(t, tracks = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'pi-youtube-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const executable = join(directory, 'fake yt-dlp.mjs');
  const logPath = join(directory, 'calls.jsonl');
  await writeFile(executable, fakeYtDlp, { mode: 0o700 });
  await writeFile(logPath, '');
  await writeFile(join(directory, 'fixture.json'), JSON.stringify({
    metadata: {
      id: videoId,
      title: 'A fixture video',
      description: 'A fixture description',
      subtitles: {},
      automatic_captions: {},
      ...tracks,
    },
    captions,
  }));

  async function calls() {
    const log = await readFile(logPath, 'utf8');
    return log.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  return { directory, executable, calls };
}

test('registers both Pi tools and returns the transcript without duplicating it in details', async t => {
  const { executable } = await fixture(t, { subtitles: { en: vttTrack } });
  const previousExecutable = process.env.PI_YOUTUBE_TRANSCRIPT_YTDLP;
  process.env.PI_YOUTUBE_TRANSCRIPT_YTDLP = executable;
  t.after(() => {
    if (previousExecutable === undefined) delete process.env.PI_YOUTUBE_TRANSCRIPT_YTDLP;
    else process.env.PI_YOUTUBE_TRANSCRIPT_YTDLP = previousExecutable;
  });

  const tools = [];
  registerExtension({ registerTool: tool => tools.push(tool) });

  assert.deepEqual(tools.map(tool => tool.name).sort(), ['youtube_transcript', 'youtube_video_info']);
  const tool = tools.find(tool => tool.name === 'youtube_transcript');
  assert.equal(typeof tool.execute, 'function');
  assert.deepEqual(tool.parameters.required, ['url']);
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['format', 'include_metadata', 'language', 'url']);
  assert.equal(tool.parameters.additionalProperties, false);

  const result = await tool.execute('fixture-call', { url: videoId, include_metadata: true });
  assert.match(result.content[0].text, /A fixture video/);
  assert.match(result.content[1].text, /Hello & welcome\./);
  assert.equal(result.details.videoId, videoId);
  assert(!Object.hasOwn(result.details, 'transcript'));
});

test('prefers authored English captions and returns readable text with optional metadata', async t => {
  const { executable, calls } = await fixture(t, {
    subtitles: { en: vttTrack, 'en-US': vttTrack },
    automatic_captions: { en: vttTrack },
  });

  const result = await fetchYoutubeTranscript({ url: `https://youtu.be/${videoId}`, include_metadata: true }, { executable });

  assert.equal(result.videoId, videoId);
  assert.equal(result.url, videoUrl);
  assert.equal(result.language, 'en');
  assert.equal(result.kind, 'manual');
  assert.equal(result.format, 'text');
  assert.match(result.transcript, /Hello & welcome\.\s+Second line\./);
  assert.doesNotMatch(result.transcript, /WEBVTT|00:00:|<c>/);
  assert.equal(result.title, 'A fixture video');
  assert.equal(result.description, 'A fixture description');

  const [metadataCall, subtitleCall, ...otherCalls] = await calls();
  assert(metadataCall.includes('--dump-single-json'));
  assert(metadataCall.includes(videoUrl));
  assert(subtitleCall.includes('--load-info-json'));
  assert(subtitleCall.includes('--write-subs'));
  assert(!subtitleCall.includes('--write-auto-subs'));
  assert.equal(subtitleCall[subtitleCall.indexOf('--sub-langs') + 1], '^en$');
  assert.deepEqual(otherCalls, []);
});

test('uses matching automatic captions when authored captions lack the requested language', async t => {
  const { executable, calls } = await fixture(t, {
    subtitles: { fr: vttTrack },
    automatic_captions: { en: vttTrack },
  });

  const result = await fetchYoutubeTranscript({ url: videoUrl, language: 'en', format: 'vtt' }, { executable });

  assert.equal(result.kind, 'automatic');
  assert.equal(result.format, 'vtt');
  assert.equal(result.transcript, captions);
  assert(!Object.hasOwn(result, 'title'));
  assert(!Object.hasOwn(result, 'description'));
  const [, subtitleCall] = await calls();
  assert(subtitleCall.includes('--write-auto-subs'));
  assert(!subtitleCall.includes('--write-subs'));
});

test('deduplicates rolling automatic captions when converting to plain text', async t => {
  const { executable } = await fixture(t, { automatic_captions: { en: vttTrack } });

  const result = await fetchYoutubeTranscript({ url: videoUrl }, { executable });

  assert.match(result.transcript, /^Hello & welcome\.\s+Second line\.$/);
});

test('uses an available language by default and refuses to substitute for an explicit language', async t => {
  const { executable, calls } = await fixture(t, { subtitles: { fr: vttTrack } });

  const result = await fetchYoutubeTranscript({ url: videoUrl }, { executable });
  assert.equal(result.language, 'fr');

  await assert.rejects(fetchYoutubeTranscript({ url: videoUrl, language: 'de' }, { executable }), {
    code: 'LANGUAGE_UNAVAILABLE',
    message: /\bde\b/,
  });
  const invocations = await calls();
  assert.equal(invocations.length, 3);
  assert(invocations[2].includes('--dump-single-json'));
});

test('reports when YouTube offers no compatible caption track', async t => {
  const { executable, calls } = await fixture(t, {
    subtitles: { en: [{ ext: 'srv3', url: vttTrack[0].url }] },
  });

  await assert.rejects(fetchYoutubeTranscript({ url: videoUrl }, { executable }), {
    code: 'NO_CAPTIONS',
    message: /caption/i,
  });
  assert.equal((await calls()).length, 1);
});

test('passes only the canonical video URL to yt-dlp and refuses invalid URL and language inputs', async t => {
  const { directory, executable, calls } = await fixture(t, { subtitles: { en: vttTrack } });
  const marker = join(directory, 'shell-was-run');
  const url = `${videoUrl}&list=$(touch\${IFS}${marker})`;

  const result = await fetchYoutubeTranscript({ url }, { executable });
  assert.equal(result.url, videoUrl);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  const [metadataCall] = await calls();
  assert(metadataCall.includes(videoUrl));
  assert(metadataCall.every(argument => !argument.includes(marker)));

  const foreignUrl = `https://www.youtube.com.evil.invalid/watch?v=${videoId}`;
  await assert.rejects(fetchYoutubeTranscript({ url: foreignUrl }, { executable }), /YouTube/i);
  await assert.rejects(fetchYoutubeTranscript({ url: videoUrl, language: 'en.*' }, { executable }), /language/i);
  assert.equal((await calls()).length, 2);
});

test('honors a cancelled request before invoking yt-dlp', async t => {
  const { executable, calls } = await fixture(t, { subtitles: { en: vttTrack } });
  const signal = AbortSignal.abort();

  await assert.rejects(fetchYoutubeTranscript({ url: videoUrl }, { executable, signal }), { name: 'AbortError' });
  assert.deepEqual(await calls(), []);
});
