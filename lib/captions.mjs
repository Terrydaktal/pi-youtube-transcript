const timestamp = String.raw`(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}`;
const timingLine = new RegExp(`^(${timestamp})[ \\t]+-->[ \\t]+(${timestamp})(?:[ \\t]|$)`);
const entities = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', apos: "'", lrm: "\u200e", rlm: "\u200f" };

function seconds(value) {
  return value.split(":").reduce((total, field) => total * 60 + Number(field), 0);
}

function decodeEntity(match, entity) {
  if (entity[0] !== "#") return Object.hasOwn(entities, entity) ? entities[entity] : match;
  const point = entity[1].toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : match;
}

export function parseWebVtt(vtt) {
  const normalized = vtt.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!/^WEBVTT(?:[ \t][^\n]*)?\n/.test(normalized)) throw new Error("The caption file is not WebVTT.");

  const cues = [];
  const blocks = normalized.split(/\n(?:[ \t]*\n)+/);
  for (const block of blocks.slice(1)) {
    const lines = block.split("\n");
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/.test(lines[0])) continue;
    const timingIndex = lines[0].includes("-->") ? 0 : 1;
    const times = timingLine.exec(lines[timingIndex] ?? "");
    if (!times) continue;
    const text = lines.slice(timingIndex + 1).join(" ")
      .replace(/<[^<>]*>/g, "")
      .replace(/&(#(?:[0-9]+|[xX][0-9a-fA-F]+)|[a-zA-Z]+);/g, decodeEntity)
      .replace(/\s+/g, " ").trim();
    if (text) cues.push({ start: seconds(times[1]), end: seconds(times[2]), text });
  }
  return cues;
}

function countRepeatedWords(previous, next) {
  for (let length = Math.min(previous.length, next.length); length > 0; length--) {
    if (previous.slice(-length).every((word, index) => word === next[index])) return length;
  }
  return 0;
}

export function captionsToText(cues, { rolling = false } = {}) {
  const lines = [];
  let previous;
  for (const cue of cues) {
    const words = cue.text.split(" ");
    // YouTube's rolling captions may copy the end of a cue into the next one.
    const repeat = rolling && previous && cue.start <= previous.end + 0.05
      ? countRepeatedWords(previous.words, words)
      : 0;
    if (repeat < words.length) lines.push(words.slice(repeat).join(" "));
    previous = { end: cue.end, words };
  }
  return lines.join(" ");
}
