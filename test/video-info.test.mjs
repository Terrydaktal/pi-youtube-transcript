import assert from 'node:assert/strict';
import { test } from 'node:test';

import registerExtension from '../index.mjs';

const videoId = 'AbCdef012-_';
const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
const oembed = {
  title: 'A fixture video',
  author_name: 'Fixture channel',
  author_url: 'https://www.youtube.com/@fixture',
  type: 'video',
  height: 113,
  width: 200,
  version: '1.0',
  provider_name: 'YouTube',
  provider_url: 'https://www.youtube.com/',
  thumbnail_height: 360,
  thumbnail_width: 480,
  thumbnail_url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  html: `<iframe src="https://www.youtube.com/embed/${videoId}"></iframe>`,
  future_field: { values: ['fixture', null, 3] },
};
const details = {
  videoId,
  url: videoUrl,
  title: oembed.title,
  uploader: oembed.author_name,
  channelUrl: oembed.author_url,
  thumbnailUrl: oembed.thumbnail_url,
  oembed,
};

function videoInfoTool() {
  const tools = [];
  registerExtension({ registerTool: tool => tools.push(tool) });
  return tools.find(tool => tool.name === 'youtube_video_info');
}

test('uses one oEmbed request for the canonical video URL and returns a summary by default', async t => {
  const tool = videoInfoTool();
  assert.equal(tool.parameters.type, 'object');
  assert.equal(tool.parameters.additionalProperties, false);
  assert.deepEqual(tool.parameters.required, ['url']);
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['format', 'url']);
  assert.equal(tool.parameters.properties.url.type, 'string');
  assert.equal(tool.parameters.properties.format.type, 'string');
  assert.deepEqual([...tool.parameters.properties.format.enum].sort(), ['oembed', 'summary']);

  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(oembed));

  const result = await tool.execute('fixture-call', { url: `https://youtu.be/${videoId}?t=45&list=fixture` });
  assert.equal(fetch.mock.callCount(), 1);
  const request = new Request(...fetch.mock.calls[0].arguments);
  const endpoint = new URL(request.url);
  assert.equal(request.method, 'GET');
  assert.equal(request.headers.has('authorization'), false);
  assert.equal(endpoint.origin, 'https://www.youtube.com');
  assert.equal(endpoint.pathname, '/oembed');
  assert.deepEqual(Object.fromEntries(endpoint.searchParams), { url: videoUrl, format: 'json' });

  assert.deepEqual(result.details, details);
  const text = result.content.filter(item => item.type === 'text').map(item => item.text).join('\n');
  const lines = text.split('\n');
  assert(lines.includes(oembed.title));
  assert.deepEqual(lines.filter(line => line.includes(oembed.author_name) || line.includes(oembed.author_url)), [
    `Channel · ${oembed.author_name} (${oembed.author_url})`,
  ]);
  assert(text.includes(oembed.thumbnail_url));
  assert(!text.includes('<iframe'));
});

test('returns the complete upstream JSON in oembed format after one request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(oembed));

  const result = await videoInfoTool().execute('fixture-call', { url: videoId, format: 'oembed' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(result.content[0].text), oembed);
  assert.deepEqual(result.details, details);
});

test('explains how to view embed data when there are no summary fields', async t => {
  const embedOnly = { type: 'video', html: oembed.html };
  t.mock.method(globalThis, 'fetch', async () => Response.json(embedOnly));

  const result = await videoInfoTool().execute('fixture-call', { url: videoId });
  assert.match(result.content[0].text, /embed data.*oembed/i);
  assert(!result.content[0].text.includes('<iframe'));
  assert.deepEqual(result.details.oembed, embedOnly);
});

test('rejects an unsupported format before requesting metadata', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected oEmbed request'));

  await assert.rejects(videoInfoTool().execute('fixture-call', { url: videoId, format: 'text' }), /summary.*oembed/i);
  assert.equal(fetch.mock.callCount(), 0);
});

test('normalizes supported video links before requesting oEmbed', async t => {
  const tool = videoInfoTool();
  const urls = {
    watch: `${videoUrl}&list=fixture`,
    Shorts: `https://www.youtube.com/shorts/${videoId}?si=fixture`,
    live: `https://www.youtube.com/live/${videoId}?si=fixture`,
    embed: `https://www.youtube.com/embed/${videoId}?autoplay=1`,
    'legacy embed': `https://www.youtube.com/v/${videoId}?autoplay=1`,
    'privacy-enhanced embed': `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`,
    'privacy-enhanced embed on the bare host': `https://youtube-nocookie.com/embed/${videoId}`,
    'YouTube Music': `https://music.youtube.com/watch?v=${videoId}&list=fixture`,
  };
  for (const [name, url] of Object.entries(urls)) {
    await t.test(name, async t => {
      const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(oembed));

      const result = await tool.execute('fixture-call', { url, format: 'summary' });
      assert.equal(result.details.url, videoUrl);
      assert.equal(result.content[0].text.split('\n')[0], oembed.title);
      assert.equal(fetch.mock.callCount(), 1);
      const request = new Request(...fetch.mock.calls[0].arguments);
      assert.equal(new URL(request.url).searchParams.get('url'), videoUrl);
    });
  }
});

test('rejects non-video inputs before requesting metadata', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected oEmbed request'));
  const tool = videoInfoTool();

  const channelId = 'UC1234567890123456789012';
  const unsupportedHost = 'Unsupported video host. Provide a YouTube video URL or an 11-character video ID.';
  const invalidInput = 'Provide a YouTube video URL or an 11-character video ID.';
  const missingVideo = 'Provide the URL of one YouTube video or its 11-character video ID.';
  const cases = [
    [`https://www.youtube.com.evil.invalid/watch?v=${videoId}`, unsupportedHost],
    ['https://vimeo.com/123456789', unsupportedHost],
    ['vimeo.com/123456789', invalidInput],
    [channelId, invalidInput],
    [`https://www.youtube.com/channel/${channelId}`, missingVideo],
    ['https://www.youtube.com/playlist?list=fixture', missingVideo],
    ['https://www.youtube.com/watch?v=short', missingVideo],
  ];
  for (const [url, message] of cases) {
    await assert.rejects(tool.execute('fixture-call', { url }), { code: 'INVALID_VIDEO', message }, url);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('reports rate limiting from YouTube', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }));

  await assert.rejects(videoInfoTool().execute('fixture-call', { url: videoId }), /rate limit|too many requests/i);
});

test('reports unavailable video metadata for HTTP 401, 403, and 404', async t => {
  const tool = videoInfoTool();
  for (const status of [401, 403, 404]) {
    await t.test(`HTTP ${status}`, async t => {
      t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }));

      await assert.rejects(tool.execute('fixture-call', { url: videoId }), error => {
        assert.match(error.message, /metadata|information/i);
        assert.match(error.message, /unavailable|not available/i);
        return true;
      });
    });
  }
});

test('preserves available fields in a partial response', async t => {
  const title = 'A fixture video';
  const partialOembed = { title, author_name: 42 };
  t.mock.method(globalThis, 'fetch', async () => Response.json(partialOembed));

  const result = await videoInfoTool().execute('fixture-call', { url: videoId });
  assert.deepEqual(result.details, {
    videoId, url: videoUrl, title, uploader: null, channelUrl: null, thumbnailUrl: null, oembed: partialOembed,
  });
});

test('reports malformed JSON and responses without usable metadata', async t => {
  const tool = videoInfoTool();
  const cases = [
    { name: 'malformed JSON', body: '{', message: /invalid (?:video information|metadata|response|JSON)/i },
    { name: 'empty metadata', body: '{"title":"","author_name":null}', message: /no (?:usable )?(?:video information|metadata)/i },
  ];
  for (const { name, body, message } of cases) {
    await t.test(name, async t => {
      t.mock.method(globalThis, 'fetch', async () => new Response(body, {
        headers: { 'Content-Type': 'application/json' },
      }));

      await assert.rejects(tool.execute('fixture-call', { url: videoId }), message);
    });
  }
});

test('honors a cancelled request before fetching metadata', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected oEmbed request'));
  const signal = AbortSignal.abort();

  await assert.rejects(videoInfoTool().execute('fixture-call', { url: videoId }, signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('propagates cancellation during the oEmbed request', async t => {
  const controller = new AbortController();
  let requestSignal;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    requestSignal = new Request(input, init).signal;
    controller.abort();
    requestSignal.throwIfAborted();
    return Response.json({ title: 'A fixture video' });
  });

  await assert.rejects(videoInfoTool().execute('fixture-call', { url: videoId }, controller.signal), {
    name: 'AbortError',
  });
  assert.equal(requestSignal.aborted, true);
});
