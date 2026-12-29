// Video in, Burmese-dubbed video and subtitles out.
import { execFile } from "node:child_process";
import { writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ASS_FONT_SCALE, layout, normalizeSubtitleStyle, outputSize, SUBTITLE_STYLES, subtitlePosition, wrap } from "../public/subtitle-layout.js";
import { videoFilterGraph } from "../public/video-editor.js";
import { UserError } from "./errors.js";
import { transcribe } from "./transcribe.js";
import { translate } from "./translate.js";
import { synthesize } from "./speak.js";

const run = promisify(execFile);
const RATE = 24000; // TTS sample rate
const MAX_MINUTES = Number(process.env.MAX_MINUTES || 10);

async function ffmpeg(args, opts = {}) {
  try {
    return await run("ffmpeg", ["-y", "-v", "error", "-nostdin", ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60_000, ...opts });
  } catch (err) {
    console.error(String(err.stderr || err.message).slice(-2000));
    throw new Error("ffmpeg failed");
  }
}

async function probe(file) {
  let info;
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-of", "json", "-show_format", "-show_streams", file], { timeout: 60_000 });
    info = JSON.parse(stdout);
  } catch {
    throw new UserError("That file is not a video I can read.");
  }
  const video = info.streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = info.streams.find((s) => s.codec_type === "audio");
  if (!video) throw new UserError("That file has no video track.");
  if (!audio) throw new UserError("That video has no sound, so there is nothing to translate.");
  const duration = Number(info.format.duration);
  if (!(duration > 0)) throw new UserError("Could not tell how long that video is.");
  if (duration > MAX_MINUTES * 60) throw new UserError(`Videos can be up to ${MAX_MINUTES} minutes long.`);
  const rotation = Math.abs(Number(video.side_data_list?.find((d) => d.rotation)?.rotation ?? video.tags?.rotate ?? 0));
  let [width, height] = [video.width, video.height];
  if (rotation % 180 === 90) [width, height] = [height, width];
  return { duration, width, height };
}

/** Group timed words ({ text, start, end } in seconds) into sentence-sized lines. */
export function toLines(words) {
  const lines = [];
  let cur = null;
  const unspaced = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]$/; // Japanese, Chinese, Thai
  for (const w of words) {
    const { start, end } = w;
    if (cur && (start - cur.end > 0.7 || end - cur.start > 9)) cur = null;
    if (!cur) lines.push((cur = { start, end, source: w.text }));
    else {
      cur.source += (unspaced.test(cur.source) ? "" : " ") + w.text;
      cur.end = end;
    }
    if (/[.?!。？！။]["'”’)]*$/.test(w.text) && end - cur.start > 1.2) cur = null;
  }
  return lines;
}

/**
 * Speak neighbouring lines in one request. It sounds more continuous and uses far fewer
 * text-to-speech calls, which Gemini limits per day.
 */
export function toBlocks(lines) {
  const blocks = [];
  for (const line of lines) {
    const block = blocks[blocks.length - 1];
    if (block && line.start - block.end < 1.2 && line.end - block.start <= 25) {
      block.lines.push(line);
      block.end = line.end;
    } else blocks.push({ start: line.start, end: line.end, lines: [line] });
  }
  return blocks;
}

/** Trim edge silence and convert to 24 kHz mono 16-bit samples, optionally sped up. */
async function toPcm(file, raw, tempo = 1) {
  const format = raw ? ["-f", "s16le", "-ar", String(RATE), "-ac", "1"] : [];
  const trim = "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse";
  const filter = tempo === 1 ? trim : `${trim},atempo=${tempo.toFixed(3)}`;
  const { stdout } = await ffmpeg([...format, "-i", file, "-af", filter, "-f", "s16le", "-ac", "1", "-ar", String(RATE), "-"], { encoding: "buffer" });
  return stdout;
}

function wavHeader(length) {
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(length, 40);
  return header;
}

/** Lay every spoken block on one track, speeding up those that overflow their slot. */
async function buildDub(lines, voice, duration, dir, onProgress) {
  const blocks = toBlocks(lines);
  const track = Buffer.alloc(Math.ceil(duration * RATE) * 2);
  let cursor = 0;
  for (const [i, block] of blocks.entries()) {
    const speech = await synthesize(block.lines.map((l) => l.my).join(" "), voice);
    const clip = path.join(dir, "clip.audio");
    await writeFile(clip, speech.audio);
    const start = Math.min(Math.max(block.start, cursor), duration);
    const isLast = i === blocks.length - 1;
    const slot = Math.max((blocks[i + 1]?.start ?? duration) - start, 0.5);
    let pcm = await toPcm(clip, speech.raw);
    const seconds = pcm.length / 2 / RATE;
    // The last block has to end with the video, so it may go a little faster.
    if (seconds > slot) pcm = await toPcm(clip, speech.raw, Math.min(seconds / slot, isLast ? 2 : 1.6));
    pcm.copy(track, Math.floor(start * RATE) * 2);
    const end = Math.min(start + pcm.length / 2 / RATE, duration);
    // Share the block's time between its subtitle lines by text length.
    const total = block.lines.reduce((n, l) => n + l.my.length, 0);
    let t = start;
    for (const line of block.lines) {
      line.dubStart = t;
      t += ((end - start) * line.my.length) / total;
      line.dubEnd = t;
    }
    cursor = end + 0.05;
    await rm(clip, { force: true });
    onProgress(i + 1, blocks.length);
  }
  const file = path.join(dir, "dub.wav");
  await writeFile(file, Buffer.concat([wavHeader(track.length), track]));
  return file;
}

/** Subtitle cues fit the box height; split long lines across their original time. */
export function toCues(lines, maxChars, maxRows = 2) {
  return lines.flatMap((l) => {
    const rows = wrap(l.my, maxChars);
    const pages = [];
    for (let i = 0; i < rows.length; i += maxRows) pages.push(rows.slice(i, i + maxRows));
    const total = rows.join("").length;
    let t = l.dubStart;
    return pages.map((page) => {
      const start = t;
      t += ((l.dubEnd - l.dubStart) * page.join("").length) / total;
      return { start, end: t, rows: page };
    });
  });
}

function stamp(seconds, sep) {
  const ms = Math.round(seconds * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
}

export function buildSubtitleTracks(lines, width, height, choice) {
  const { fontSize, outline, maxChars, maxRows } = layout(width, height, choice);
  const cues = toCues(lines, maxChars, maxRows);
  const positioned = subtitlePosition(width, height, choice);
  const position = `{\\an${positioned.anchor}\\pos(${+positioned.x.toFixed(1)},${+positioned.y.toFixed(1)})\\clip(${+positioned.left.toFixed(1)},${+positioned.top.toFixed(1)},${+positioned.right.toFixed(1)},${+positioned.bottom.toFixed(1)})}`;
  const srt = cues.map((c, i) => `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.end, ",")}\n${c.rows.join("\n")}\n`).join("\n");
  const vtt = "WEBVTT\n\n" + cues.map((c) => `${stamp(c.start, ".")} --> ${stamp(c.end, ".")}\n${c.rows.join("\n")}\n`).join("\n");
  const at = (s) => stamp(s, ".").slice(1, -1); // ASS wants H:MM:SS.cc
  const renderedCues = choice.visible === false ? [] : cues;
  const style = SUBTITLE_STYLES[normalizeSubtitleStyle(choice?.style)];
  const assFontSize = Math.round(fontSize * ASS_FONT_SCALE);
  const assOutline = style.borderStyle === 3 ? Math.max(4, Math.round(fontSize * 0.16)) : outline;
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: D,Noto Sans Myanmar,${assFontSize},${style.primary},${style.outline},${style.back},${style.bold},${style.borderStyle},${assOutline},${style.shadow},2,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Text
${renderedCues.map((c) => `Dialogue: 0,${at(c.start)},${at(c.end)},D,${position}${c.rows.map((r) => r.replace(/[{}\\]/g, "")).join("\\N")}`).join("\n")}
`;
  return { srt, vtt, ass };
}

async function writeSubtitles(lines, width, height, dir, choice) {
  const tracks = buildSubtitleTracks(lines, width, height, choice);
  await Promise.all([
    writeFile(path.join(dir, "subtitles.srt"), tracks.srt),
    writeFile(path.join(dir, "subtitles.vtt"), tracks.vtt),
    writeFile(path.join(dir, "subtitles.ass"), tracks.ass),
  ]);
}

/** Mix the Burmese track over the original and write subtitles, with or without burning them in. */
export async function render({ dir, lines, dub, duration, width, height, background, burn, subtitle, blurRegions = [] }) {
  const { width: w, height: h } = outputSize(width, height);
  await writeSubtitles(lines, w, h, dir, subtitle);
  const video = videoFilterGraph(w, h, blurRegions, burn);
  await ffmpeg(
    ["-i", "input", "-i", path.basename(dub),
      "-filter_complex",
      `${video};[0:a:0]aresample=48000,volume=${background}[bg];[1:a]aresample=48000[fg];[bg][fg]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[a]`,
      "-map", "[video]", "-map", "[a]", "-t", String(duration),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-threads", "2",
      "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-movflags", "+faststart", "dubbed.mp4"],
    { cwd: dir },
  );
}

export async function processVideo({ dir, voice, language, background, burn, subtitle, blurRegions }, report) {
  const input = path.join(dir, "input");
  report("listening", 5);
  const { duration, width, height } = await probe(input);
  const speech = path.join(dir, "speech.mp3");
  await ffmpeg(["-i", input, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", speech]);
  const heard = toLines(await transcribe(speech, language));
  if (!heard.length) throw new UserError("I could not hear any speech in that video.");
  report("translating", 25);
  const lines = await translate(heard);
  report("speaking", 40);
  const dub = await buildDub(lines, voice, duration, dir, (n, total) => report("speaking", 40 + Math.round((n / total) * 40), lines));
  report("rendering", 85, lines);
  await render({ dir, lines, dub, duration, width, height, background, burn, subtitle, blurRegions });
  await Promise.all([speech, dub].map((f) => rm(f, { force: true })));
  return lines;
}
