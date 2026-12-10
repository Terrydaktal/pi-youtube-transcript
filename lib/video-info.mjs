import { normalizeVideo } from "./youtube.mjs";

function optionalText(value) {
  return typeof value === "string" ? value.trim() || null : null;
}

export async function fetchYoutubeVideoInfo({ url }, { signal } = {}) {
  const videoId = normalizeVideo(url);
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const endpoint = new URL("https://www.youtube.com/oembed");
  endpoint.searchParams.set("url", canonicalUrl);
  endpoint.searchParams.set("format", "json");

  const deadline = AbortSignal.timeout(10_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  requestSignal.throwIfAborted();

  let response;
  try {
    response = await fetch(endpoint, { signal: requestSignal });
  } catch (cause) {
    requestSignal.throwIfAborted();
    throw new Error("Could not reach YouTube to look up video information.", { cause });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) {
      throw new Error("YouTube is rate limiting video information requests. Try again later.");
    }
    if ([401, 403, 404].includes(response.status)) {
      throw new Error("YouTube oEmbed information is unavailable for this video.");
    }
    throw new Error(`YouTube could not return video information (HTTP ${response.status}).`);
  }

  let info;
  try {
    info = await response.json();
  } catch (cause) {
    requestSignal.throwIfAborted();
    throw new Error("YouTube returned invalid video information.", { cause });
  }
  const title = optionalText(info?.title);
  const uploader = optionalText(info?.author_name);
  const channelUrl = optionalText(info?.author_url);
  const thumbnailUrl = optionalText(info?.thumbnail_url);
  if (![title, uploader, channelUrl, thumbnailUrl, optionalText(info?.html)].some(Boolean)) {
    throw new Error("YouTube returned no usable video information.");
  }
  return { videoId, url: canonicalUrl, title, uploader, channelUrl, thumbnailUrl, oembed: info };
}
