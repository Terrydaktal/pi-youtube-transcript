import assert from 'node:assert/strict';
import { test } from 'node:test';

import registerExtension from '../index.mjs';

const videoId = 'AbCdef012-_';
const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
const oembed = {
  title: 'A fixture video',
  author_name: 'Fixture channel',
  author_url: 'https://www.youtube.com/@fixture',
};
const details = {
  videoId,
  url: videoUrl,
  title: oembed.title,
  uploader: oembed.author_name,
  channelUrl: oembed.author_url,
};

function videoInfoTool() {
  const tools = [];
  registerExtension({ registerTool: tool => tools.push(tool) });
  return tools.find(tool => tool.name === 'youtube_video_info');
}

test('uses one oEmbed request for the canonical video URL and returns video information', async t => {
  const tool = videoInfoTool();
  assert.equal(tool.parameters.type, 'object');
  assert.equal(tool.parameters.additionalProperties, false);
  assert.deepEqual(tool.parameters.required, ['url']);
  assert.deepEqual(Object.keys(tool.parameters.properties), ['url']);
  assert.equal(tool.parameters.properties.url.type, 'string');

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
  assert.deepEqual(result.content, [{
    type: 'text',
    text: [oembed.title, `Uploader · ${oembed.author_name}`, `Channel · ${oembed.author_url}`].join('\n'),
  }]);
});

test('rejects non-video inputs before requesting metadata', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected oEmbed request'));
  const tool = videoInfoTool();

  for (const url of ['https://vimeo.com/123456789', 'https://www.youtube.com/playlist?list=fixture']) {
    await assert.rejects(tool.execute('fixture-call', { url }), { code: 'INVALID_VIDEO' }, url);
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
    videoId, url: videoUrl, title, uploader: null, channelUrl: null,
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
