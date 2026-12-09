# pi-youtube-tools

`youtube_transcript` gives Pi the existing captions for a YouTube video. It ports
the transcript feature from `chatbot` and uses yt-dlp to find and download the
caption track. It supports uploader-provided and automatic captions.

## Install

Use Node.js 22 or newer and a current yt-dlp with its YouTube JavaScript support.
The extension uses the Node.js runtime already used by Pi.

```sh
UV_CACHE_DIR=/data/.cache/uv uv tool install 'yt-dlp[default]'
pi --extension "$HOME/Dev/pi-youtube-tools/index.mjs"
```

For automatic discovery in standard Pi, link the checkout into the extensions
directory once.

```sh
mkdir -p "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions"
ln -s "$HOME/Dev/pi-youtube-tools" "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/pi-youtube-tools"
```

The managed Radiance launcher loads explicitly selected extensions. Append the
extension to the Pi arguments when resuming a session.

```sh
"$HOME/tasks/qwen/scripts/pi-remote-qwen-radiance" --no-install --thinking xhigh -- \
  --session last --extension "$HOME/Dev/pi-youtube-tools/index.mjs"
```

If yt-dlp is installed outside `PATH`, set `PI_YOUTUBE_TRANSCRIPT_YTDLP` to the
path of that executable before starting Pi.

## Use

Ask Pi to summarize a link, quote a passage from its captions, or fetch a subtitle
track in a particular language. For example, “Fetch Spanish subtitles for
`https://youtu.be/iG9CE55wbtY` as WebVTT and include the title.”

| Tool parameter | Behavior |
| --- | --- |
| `url` | YouTube video URL or 11-character video ID. Watch, short, embed, and live video links are accepted. |
| `language` | Optional language code such as `en`, `en-US`, or `es`. An explicit code stays within its language family. With no code, English is preferred and the tool can fall back to another available language. |
| `format` | `text` for a readable transcript or `vtt` for the original timestamps and cue text. The default is `text`. |
| `include_metadata` | Include the video title and description when `true`. |

The result identifies the selected language and whether the track is manual or
automatic. Plain text removes cue markup and collapses repeated words from
rolling automatic captions. The extension processes public caption tracks without
importing browser cookies. A video without available captions returns an error.

## Repository layout

```text
index.mjs                 Pi tool registration and result formatting
lib/youtube.mjs           Video input validation, caption selection, and yt-dlp execution
lib/captions.mjs          WebVTT parsing and readable transcript conversion
test/transcript.test.mjs  Offline tool and provider regression tests
```

Run `npm test` to exercise the tool with local caption fixtures.
