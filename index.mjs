import { fetchYoutubeTranscript } from "./lib/youtube.mjs";
import { fetchYoutubeVideoInfo } from "./lib/video-info.mjs";

export default function youtubeTranscriptExtension(pi) {
  pi.registerTool({
    name: "youtube_transcript",
    label: "YouTube Transcript",
    description: "Read one YouTube video's existing captions to summarize what was said, quote a passage, or locate it by timestamp. Returns the selected language and whether the track is manual or automatic. Requires an available public caption track.",
    promptSnippet: "Read existing YouTube captions as plain text or timestamped WebVTT",
    promptGuidelines: [
      "Use youtube_transcript for spoken content when you have a video URL or ID. Choose vtt for time references. The evidence comes from the selected caption track, which can contain transcription errors and omit on-screen details.",
    ],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "URL for one YouTube video (including youtu.be, Shorts, live, and embed links) or its 11-character ID." },
        language: { type: "string", description: "Require a caption language code, such as en, en-US, or es. A code also accepts more specific variants. Omit to prefer English with fallback to an available language." },
        format: { type: "string", enum: ["text", "vtt"], description: "Use text (default) for readable captions or vtt to preserve WebVTT cues and timestamps." },
        include_metadata: { type: "boolean", description: "Set true to include the video's title and description alongside the captions (default false)." },
      },
      required: ["url"],
    },
    async execute(_toolCallId, params, signal) {
      const { transcript, ...details } = await fetchYoutubeTranscript(params, { signal });
      const label = `YouTube captions · ${details.language} (${details.kind})`;
      const metadata = [details.title, details.description].filter(Boolean).join("\n\n");
      return {
        content: [{ type: "text", text: metadata ? `${label}\n\n${metadata}` : label }, { type: "text", text: transcript }],
        details,
      };
    },
  });

  pi.registerTool({
    name: "youtube_video_info",
    label: "YouTube Video Info",
    description: "Look up the title, channel, and thumbnail for one YouTube video. Request oEmbed JSON for the iframe, dimensions, and other embed metadata.",
    promptSnippet: "Look up a YouTube video's title, channel, thumbnail, or embed data",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "YouTube video URL or 11-character video ID." },
        format: { type: "string", enum: ["summary", "oembed"], description: "Use summary (default) for readable video information or oembed for YouTube's complete JSON response." },
      },
      required: ["url"],
    },
    async execute(_toolCallId, params, signal) {
      const { format = "summary" } = params;
      if (format !== "summary" && format !== "oembed") {
        throw new Error("Choose summary or oembed for format.");
      }
      const details = await fetchYoutubeVideoInfo(params, { signal });
      if (format === "oembed") {
        return { content: [{ type: "text", text: JSON.stringify(details.oembed, null, 2) }], details };
      }
      const { title, uploader, channelUrl, thumbnailUrl } = details;
      const channel = uploader && channelUrl ? `${uploader} (${channelUrl})` : uploader ?? channelUrl;
      const text = [title, channel && `Channel · ${channel}`, thumbnailUrl && `Thumbnail · ${thumbnailUrl}`]
        .filter(Boolean).join("\n");
      return { content: [{ type: "text", text: text || "YouTube returned embed data. Use format oembed to view it." }], details };
    },
  });
}
