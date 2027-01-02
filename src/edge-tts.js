import { execFile } from "node:child_process";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { UserError } from "./errors.js";

const execFileAsync = promisify(execFile);
const ALLOWED_VOICES = new Set(["my-MM-ThihaNeural", "my-MM-NilarNeural"]);
const MAX_TEXT_LENGTH = 5000;
const MIN_SPEED = -50;
const MAX_SPEED = 50;
const MIN_PITCH = -20;
const MAX_PITCH = 20;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function validateEdgeTtsRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new UserError("Invalid TTS request.", 400);
  }
  if (typeof input.text !== "string" || !input.text.trim()) {
    throw new UserError("စာသားထည့်ပေးပါ။", 400);
  }
  if (Array.from(input.text).length > MAX_TEXT_LENGTH) {
    throw new UserError("စာသားအရှည်ကန့်သတ်ချက် ကျော်နေပါတယ်။", 400);
  }
  if (!ALLOWED_VOICES.has(input.voice)) {
    throw new UserError("ရွေးချယ်ထားသော Edge အသံ မမှန်ပါ။", 400);
  }
  if (!Number.isInteger(input.speed) || input.speed < MIN_SPEED || input.speed > MAX_SPEED || input.speed % 5 !== 0) {
    throw new UserError("အမြန်နှုန်းကို -50 မှ +50 အတွင်း 5% အဆင့်ဖြင့် ရွေးပါ။", 400);
  }
  if (!Number.isInteger(input.pitch) || input.pitch < MIN_PITCH || input.pitch > MAX_PITCH) {
    throw new UserError("အသံမြင့်နှုန်းကို -20 မှ +20 Hz အတွင်း ရွေးပါ။", 400);
  }
  return {
    text: input.text.trim(),
    voice: input.voice,
    speed: input.speed,
    pitch: input.pitch,
  };
}

export const PREVIEW_SAMPLE_TEXT = "မင်္ဂလာပါ။ VoiceX AI မှ ကြိုဆိုပါတယ်။ ဒါက မြန်မာအသံနမူနာ ဖြစ်ပါတယ်။";

export function validateEdgeTtsPreviewRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new UserError("Invalid TTS preview request.", 400);
  }
  const mode = input.mode;
  if (mode !== "default" && mode !== "adjusted") {
    throw new UserError("Invalid preview mode.", 400);
  }
  const speed = mode === "default" ? 0 : input.speed;
  const pitch = mode === "default" ? 0 : input.pitch;
  const validated = validateEdgeTtsRequest({
    text: PREVIEW_SAMPLE_TEXT,
    voice: input.voice,
    speed,
    pitch,
  });
  return { ...validated, mode };
}

function isMp3(audio) {
  if (audio.length < 128) return false;
  if (audio.subarray(0, 3).toString("latin1") === "ID3") return true;
  for (let i = 0; i < Math.min(audio.length - 1, 4096); i++) {
    if (audio[i] === 0xff && (audio[i + 1] & 0xe0) === 0xe0) return true;
  }
  return false;
}

function sanitizeStderr(stderr, text) {
  let output = String(stderr || "").replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
  const secrets = [text, JSON.stringify(text).slice(1, -1), process.env.TELEGRAM_BOT_TOKEN];
  for (const secret of secrets) {
    if (secret) output = output.replaceAll(secret, "[redacted]");
  }
  return output
    .replace(/\bauthorization\s*[:=]\s*[^\r\n]*/gi, "Authorization: [redacted]")
    .replace(/\b(?:bearer|tma)\s+\S+/gi, "[redacted]")
    .replace(/\b(bot[_-]?token|api[_-]?key|token|secret|password)\b(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[redacted]")
    .replace(/https?:\/\/[^/\s:@]+:[^@\s/]+@/gi, "https://[redacted]@")
    .slice(-2048);
}

export function createEdgeTtsGenerator({
  edgeTtsBin = process.env.EDGE_TTS_BIN || "/opt/edge-tts/bin/edge-tts",
  ffmpegBin = process.env.FFMPEG_BIN || "ffmpeg",
  timeoutMs = 90_000,
  run = execFileAsync,
} = {}) {
  return async function synthesizeEdgeTts(text, voice, speed = 0, pitch = 0) {
    const request = validateEdgeTtsRequest({ text, voice, speed, pitch });
    let dir;
    try {
      dir = await mkdtemp(path.join(os.tmpdir(), "voicex-edge-"));
    } catch (error) {
      console.error("Edge TTS temporary directory creation failed.", error.code || "unknown");
      throw new UserError("Edge TTS temporary storage is unavailable.", 503);
    }
    const output = path.join(dir, "speech.mp3");
    const rate = `${request.speed >= 0 ? "+" : ""}${request.speed}%`;
    const pitchValue = `${request.pitch >= 0 ? "+" : ""}${request.pitch}Hz`;

    try {
      await run(edgeTtsBin, [
        "--voice", request.voice,
        "--text", request.text,
        `--rate=${rate}`,
        `--pitch=${pitchValue}`,
        "--write-media", output,
      ], { timeout: timeoutMs, maxBuffer: 1024 * 1024 });

      const { size } = await stat(output).catch(() => ({ size: 0 }));
      if (!size) throw new UserError("Edge TTS returned an empty audio file.", 502);
      if (size > MAX_AUDIO_BYTES) throw new UserError("Generated audio exceeds the file size limit.", 502);
      const audio = await readFile(output);
      if (!isMp3(audio)) throw new UserError("Edge TTS returned an invalid MP3 file.", 502);

      await run(ffmpegBin, ["-v", "error", "-i", output, "-f", "null", "-"], {
        timeout: Math.min(timeoutMs, 15_000),
        maxBuffer: 1024 * 1024,
      });
      return audio;
    } catch (error) {
      if (error instanceof UserError) throw error;
      const timedOut = error.code === "ETIMEDOUT" || error.killed;
      if (timedOut) {
        throw new UserError("Edge TTS timed out. Please try again.", 504);
      }
      if (error.code === "ENOENT" && error.path === edgeTtsBin) {
        console.error("Edge TTS executable is unavailable.");
        throw new UserError("Edge TTS is not available on this server.", 503);
      }
      console.error("Edge TTS generation failed.", error.code || "unknown", sanitizeStderr(error.stderr, request.text));
      throw new UserError("Edge TTS is temporarily unavailable. Please try again.", 502);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

export const synthesizeEdgeTts = createEdgeTtsGenerator();

const MAX_WAV_BYTES = 50 * 1024 * 1024;

export function isWavHeader(header) {
  return (
    Buffer.isBuffer(header) &&
    header.length >= 12 &&
    header.subarray(0, 4).toString("latin1") === "RIFF" &&
    header.subarray(8, 12).toString("latin1") === "WAVE"
  );
}

export function createMp3ToWavConverter({
  ffmpegBin = process.env.FFMPEG_BIN || "ffmpeg",
  timeoutMs = 60_000,
  maxBytes = MAX_WAV_BYTES,
  run = execFileAsync,
} = {}) {
  return async function convertMp3ToWav(mp3Path) {
    if (typeof mp3Path !== "string" || !mp3Path) {
      throw new UserError("Generated audio file is unavailable.", 404);
    }
    let dir;
    try {
      dir = await mkdtemp(path.join(os.tmpdir(), "voicex-wav-"));
    } catch (error) {
      console.error("WAV temporary directory creation failed.", error.code || "unknown");
      throw new UserError("WAV temporary storage is unavailable.", 503);
    }
    const wavPath = path.join(dir, "speech.wav");
    const cleanup = () => rm(dir, { recursive: true, force: true });

    try {
      await run(ffmpegBin, [
        "-y",
        "-v", "error",
        "-i", mp3Path,
        "-vn",
        "-acodec", "pcm_s16le",
        "-ar", "24000",
        "-ac", "1",
        wavPath,
      ], { timeout: timeoutMs, maxBuffer: 1024 * 1024 });

      const { size } = await stat(wavPath).catch(() => ({ size: 0 }));
      if (size < 44) throw new UserError("WAV conversion returned an empty audio file.", 502);
      if (size > maxBytes) throw new UserError("Converted WAV file exceeds the size limit.", 413);

      const handle = await open(wavPath, "r");
      let header;
      try {
        header = Buffer.alloc(12);
        const { bytesRead } = await handle.read(header, 0, 12, 0);
        header = header.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
      if (!isWavHeader(header)) throw new UserError("WAV conversion produced an invalid file.", 502);

      return { wavPath, size, cleanup };
    } catch (error) {
      await cleanup();
      if (error instanceof UserError) throw error;
      if (error.code === "ETIMEDOUT" || error.killed) {
        throw new UserError("WAV conversion timed out. Please try again.", 504);
      }
      if (error.code === "ENOENT" && error.path === ffmpegBin) {
        console.error("FFmpeg executable is unavailable.");
        throw new UserError("WAV conversion is not available on this server.", 503);
      }
      console.error("WAV conversion failed.", error.code || "unknown", sanitizeStderr(error.stderr, ""));
      throw new UserError("Could not convert audio to WAV. Please try again.", 502);
    }
  };
}

export const convertMp3ToWav = createMp3ToWavConverter();
