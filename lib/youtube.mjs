import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { captionsToText, parseWebVtt } from "./captions.mjs";

const execFileAsync = promisify(execFile);
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const languagePattern = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const embedHosts = new Set(["youtube-nocookie.com", "www.youtube-nocookie.com"]);
const ytdlpOptions = [
  "--ignore-config", "--no-plugin-dirs", "--no-playlist", "--skip-download", "--no-progress",
  "--ignore-no-formats-error", "--socket-timeout", "10", "--retries", "1", "--js-runtimes", "node",
];

function transcriptError(code, message) {
  return Object.assign(new Error(message), { code });
}

export function normalizeVideo(input) {
  const value = typeof input === "string" ? input.trim() : "";
  if (videoIdPattern.test(value)) return value;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw transcriptError("INVALID_VIDEO", "Provide a YouTube video URL or an 11-character video ID.");
  }
  const { hostname, pathname, protocol, username, password, port } = parsed;
  const shortHost = hostname === "youtu.be" || hostname === "www.youtu.be";
  const videoHost = youtubeHosts.has(hostname);
  const embedHost = embedHosts.has(hostname);
  if (!shortHost && !videoHost && !embedHost) {
    throw transcriptError("INVALID_VIDEO", "Unsupported video host. Provide a YouTube video URL or an 11-character video ID.");
  }

  let id;
  if ((protocol === "https:" || protocol === "http:") && !username && !password && !port) {
    if (shortHost) {
      id = /^\/([^/]+)\/?$/.exec(pathname)?.[1];
    } else if (videoHost) {
      id = pathname === "/watch" ? parsed.searchParams.get("v") : /^\/(?:embed|shorts|live|v)\/([^/]+)\/?$/.exec(pathname)?.[1];
    } else {
      id = /^\/embed\/([^/]+)\/?$/.exec(pathname)?.[1];
    }
  }
  if (typeof id !== "string" || !videoIdPattern.test(id)) {
    throw transcriptError("INVALID_VIDEO", "Provide the URL of one YouTube video or its 11-character video ID.");
  }
  return id;
}

function listTracks(info) {
  const tracks = [];
  for (const [kind, subtitles] of [["manual", info.subtitles], ["automatic", info.automatic_captions]]) {
    for (const [language, formats] of Object.entries(subtitles ?? {})) {
      if (!languagePattern.test(language) || !Array.isArray(formats)) continue;
      if (formats.some((entry) => entry?.ext === "vtt" && typeof entry.url === "string")) {
        tracks.push({ language, kind });
      }
    }
  }
  return tracks;
}

function pickTrack(info, language) {
  const tracks = listTracks(info);
  if (tracks.length === 0) throw transcriptError("NO_CAPTIONS", "YouTube did not provide any WebVTT caption tracks for this video.");

  const preferred = (language ?? "en").toLowerCase();
  const matches = tracks.filter((track) => {
    const available = track.language.toLowerCase();
    return available === preferred || available.startsWith(`${preferred}-`);
  });
  if (matches.length) {
    return matches.find((track) => track.kind === "manual" && track.language.toLowerCase() === preferred) ??
      matches.find((track) => track.kind === "manual") ??
      matches.find((track) => track.language.toLowerCase() === preferred) ?? matches[0];
  }
  if (language !== undefined) {
    const available = [...new Set(tracks.map((track) => track.language))].sort();
    throw transcriptError("LANGUAGE_UNAVAILABLE", `YouTube did not provide captions in ${language}. Available languages: ${available.join(", ")}.`);
  }
  return tracks.find((track) => track.language.toLowerCase() === info.language?.toLowerCase()) ??
    tracks.find((track) => track.language.endsWith("-orig")) ?? tracks[0];
}

async function runYtDlp(executable, args, signal, deadline) {
  try {
    return (await execFileAsync(executable, [...ytdlpOptions, ...args], {
      encoding: "utf8", maxBuffer: 32 * 1024 * 1024, signal,
    })).stdout;
  } catch (error) {
    if (deadline.aborted && signal.reason === deadline.reason) {
      throw transcriptError("TIMED_OUT", "YouTube did not return the captions within 45 seconds.");
    }
    signal.throwIfAborted();
    if (error.code === "ENOENT") {
      throw transcriptError("YTDLP_NOT_FOUND", "yt-dlp is required. Install it with uv tool install 'yt-dlp[default]' or add it to PATH.");
    }
    const output = error.stderr?.trim().split(/\r?\n/).at(-1);
    throw transcriptError("YTDLP_FAILED", `yt-dlp could not retrieve the captions${output ? `: ${output}` : ` (${error.code ?? "unknown error"}).`}`);
  }
}

export async function fetchYoutubeTranscript({ url, language, format = "text", include_metadata = false }, {
  signal, executable = process.env.PI_YOUTUBE_TRANSCRIPT_YTDLP || "yt-dlp",
} = {}) {
  const videoId = normalizeVideo(url);
  if (language !== undefined && (typeof language !== "string" || !languagePattern.test(language))) {
    throw transcriptError("INVALID_LANGUAGE", "Use a language code such as en, en-US, or es.");
  }
  if (format !== "text" && format !== "vtt") throw transcriptError("INVALID_FORMAT", "Choose text or vtt for format.");
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const deadline = AbortSignal.timeout(45_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  requestSignal.throwIfAborted();

  const videoJson = await runYtDlp(executable, ["--dump-single-json", "--", canonicalUrl], requestSignal, deadline);
  let info;
  try {
    info = JSON.parse(videoJson);
  } catch {
    throw transcriptError("INVALID_METADATA", "yt-dlp returned invalid video metadata.");
  }
  if (info?.id !== videoId) throw transcriptError("INVALID_METADATA", "yt-dlp returned metadata for a different video.");
  const { language: selectedLanguage, kind } = pickTrack(info, language);

  const directory = await mkdtemp(join(tmpdir(), "pi-youtube-transcript-"));
  let vtt;
  try {
    const infoPath = join(directory, "video.json");
    await writeFile(infoPath, videoJson, { mode: 0o600 });
    await runYtDlp(executable, [
      "--load-info-json", infoPath, kind === "manual" ? "--write-subs" : "--write-auto-subs",
      "--sub-langs", `^${selectedLanguage}$`, "--sub-format", "vtt", "--output", join(directory, "caption.%(ext)s"),
    ], requestSignal, deadline);
    try {
      vtt = await readFile(join(directory, `caption.${selectedLanguage}.vtt`), { encoding: "utf8", signal: requestSignal });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      throw transcriptError("CAPTION_DOWNLOAD_FAILED", `yt-dlp did not produce the ${selectedLanguage} caption file.`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  const cues = parseWebVtt(vtt);
  if (cues.length === 0) throw transcriptError("EMPTY_CAPTIONS", `YouTube's ${selectedLanguage} caption track is empty.`);
  return {
    videoId, url: canonicalUrl, language: selectedLanguage, kind, format,
    transcript: format === "vtt" ? vtt : captionsToText(cues, { rolling: kind === "automatic" }),
    ...(include_metadata ? { title: info.title ?? null, description: info.description ?? null } : {}),
  };
}
