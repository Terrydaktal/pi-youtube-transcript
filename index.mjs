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
    description: "Look up the title, uploader, and channel link for one YouTube video.",
    promptSnippet: "Look up a YouTube video's title, uploader, and channel link",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "YouTube video URL or 11-character video ID." },
      },
      required: ["url"],
    },
    async execute(_toolCallId, params, signal) {
      const details = await fetchYoutubeVideoInfo(params, { signal });
      const { title, uploader, channelUrl } = details;
      const text = [title, uploader && `Uploader · ${uploader}`, channelUrl && `Channel · ${channelUrl}`]
        .filter(Boolean).join("\n");
      return { content: [{ type: "text", text }], details };
    },
  });
}
