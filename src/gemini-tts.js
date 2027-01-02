import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isWavHeader } from "./edge-tts.js";
import { UserError } from "./errors.js";

const execFileAsync = promisify(execFile);

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
export const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const APPROVED_GEMINI_VOICES = new Set([
  "Charon",
  "Fenrir",
  "Algenib",
  "Zephyr",
  "Aoede",
  "Sulafat",
]);

const MAX_TEXT_LENGTH = 5000;
const MIN_SPEED = -50;
const MAX_SPEED = 50;
const MIN_PITCH = -20;
const MAX_PITCH = 20;
const MAX_WAV_BYTES = 50 * 1024 * 1024;
const MAX_MP3_BYTES = 25 * 1024 * 1024;
const GEMINI_SAMPLE_RATE = 24000;

function isMp3(audio) {
  if (!Buffer.isBuffer(audio) || audio.length < 128) return false;
  if (audio.subarray(0, 3).toString("latin1") === "ID3") return true;
  for (let i = 0; i < Math.min(audio.length - 1, 4096); i++) {
    if (audio[i] === 0xff && (audio[i + 1] & 0xe0) === 0xe0) return true;
  }
  return false;
}

/**
 * Gemini v1beta/interactions does not expose numeric speed/pitch sliders.
 * Apply bounded FFmpeg post-processing while preserving voice identity.
 */
export function buildGeminiAudioFilter(speed = 0, pitch = 0) {
  const clampedSpeed = Math.max(MIN_SPEED, Math.min(MAX_SPEED, Number(speed) || 0));
  const clampedPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, Number(pitch) || 0));
  const filters = [];

  let tempoFactor = 1 + clampedSpeed / 100;
  if (clampedPitch !== 0) {
    // Map -20..+20 slider range to +/-2 semitones so voice identity stays intact.
    const semitones = (clampedPitch / MAX_PITCH) * 2;
    const pitchRatio = Math.pow(2, semitones / 12);
    filters.push(`asetrate=${Math.round(GEMINI_SAMPLE_RATE * pitchRatio)}`);
    filters.push(`aresample=${GEMINI_SAMPLE_RATE}`);
    tempoFactor /= pitchRatio;
  }

  let remaining = Math.max(0.25, Math.min(4.0, tempoFactor));
  while (remaining < 0.5) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  while (remaining > 2.0) {
    filters.push("atempo=2.0");
    remaining /= 2.0;
  }
  if (Math.abs(remaining - 1) > 0.005) {
    filters.push(`atempo=${remaining.toFixed(4)}`);
  }

  return filters.join(",");
}

function validateGeminiInput(text, voice, speed, pitch) {
  if (typeof text !== "string" || !text.trim()) {
    throw new UserError("စာသားထည့်ပေးပါ။", 400);
  }
  if (Array.from(text).length > MAX_TEXT_LENGTH) {
    throw new UserError("စာသားအရှည်ကန့်သတ်ချက် ကျော်နေပါတယ်။", 400);
  }
  if (!APPROVED_GEMINI_VOICES.has(voice)) {
    throw new UserError("ရွေးချယ်ထားသော Gemini အသံ မမှန်ပါ။", 400);
  }
  if (!Number.isInteger(speed) || speed < MIN_SPEED || speed > MAX_SPEED || speed % 5 !== 0) {
    throw new UserError("အမြန်နှုန်းကို -50 မှ +50 အတွင်း 5% အဆင့်ဖြင့် ရွေးပါ။", 400);
  }
  if (!Number.isInteger(pitch) || pitch < MIN_PITCH || pitch > MAX_PITCH) {
    throw new UserError("အသံမြင့်နှုန်းကို -20 မှ +20 Hz အတွင်း ရွေးပါ။", 400);
  }
  return { text: text.trim(), voice, speed, pitch };
}

function extractGeminiAudio(data) {
  const audioBlocks = (data?.steps || [])
    .filter((step) => step?.type === "model_output")
    .flatMap((step) => step?.content || [])
    .filter((part) => part?.type === "audio");
  const audio = audioBlocks[audioBlocks.length - 1];
  if (!audio || typeof audio.data !== "string" || !audio.data.trim()) {
    throw new UserError("Gemini TTS returned an empty audio response.", 502);
  }
  const mime = String(audio.mime_type || audio.mimeType || "").toLowerCase();
  if (mime && !mime.includes("wav")) {
    throw new UserError("Gemini TTS returned an unexpected audio format.", 502);
  }
  const wavBuffer = Buffer.from(audio.data, "base64");
  if (wavBuffer.length < 44 || wavBuffer.length > MAX_WAV_BYTES || !isWavHeader(wavBuffer)) {
    throw new UserError("Gemini TTS returned an invalid WAV audio file.", 502);
  }
  return wavBuffer;
}

export function createGeminiTtsGenerator({
  apiKey,
  fetchImpl = fetch,
  ffmpegBin = process.env.FFMPEG_BIN || "ffmpeg",
  timeoutMs = 90_000,
  run = execFileAsync,
} = {}) {
  return async function synthesizeGeminiTts(text, voice, speed = 0, pitch = 0) {
    const request = validateGeminiInput(text, voice, speed, pitch);
    const resolvedKey = typeof apiKey === "function"
      ? apiKey()
      : (apiKey ?? process.env.GEMINI_API_KEY);
    if (typeof resolvedKey !== "string" || !resolvedKey.trim()) {
      throw new UserError("Gemini TTS is not configured on this server.", 503);
    }

    let response;
    try {
      response = await fetchImpl(GEMINI_INTERACTIONS_URL, {
        method: "POST",
        headers: {
          "x-goog-api-key": resolvedKey.trim(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: GEMINI_TTS_MODEL,
          input: [
            {
              type: "user_input",
              content: [{ type: "text", text: request.text }],
            },
          ],
          response_format: { type: "audio" },
          generation_config: {
            speech_config: [{ voice: request.voice }],
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw new UserError("Gemini TTS timed out. Please try again.", 504);
      }
      throw new UserError("Gemini TTS is temporarily unavailable. Please try again.", 502);
    }

    if (!response.ok) {
      await response.text().catch(() => "");
      if (response.status === 401 || response.status === 403) {
        throw new UserError("Gemini TTS authentication failed.", 502);
      }
      if (response.status === 429) {
        throw new UserError("Gemini TTS quota exceeded. Please try again later.", 429);
      }
      throw new UserError("Gemini TTS is temporarily unavailable. Please try again.", 502);
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new UserError("Gemini TTS returned an invalid response.", 502);
    }

    const wavBuffer = extractGeminiAudio(payload);

    let dir;
    try {
      dir = await mkdtemp(path.join(os.tmpdir(), "voicex-gemini-"));
    } catch {
      throw new UserError("Gemini TTS temporary storage is unavailable.", 503);
    }

    const inWav = path.join(dir, "input.wav");
    const outMp3 = path.join(dir, "output.mp3");
    try {
      await writeFile(inWav, wavBuffer, { mode: 0o600 });
      const args = ["-y", "-v", "error", "-i", inWav, "-vn"];
      const af = buildGeminiAudioFilter(request.speed, request.pitch);
      if (af) args.push("-filter:a", af);
      args.push("-ar", String(GEMINI_SAMPLE_RATE), "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "128k", outMp3);

      await run(ffmpegBin, args, {
        timeout: Math.min(timeoutMs, 60_000),
        maxBuffer: 1024 * 1024,
      });

      const { size } = await stat(outMp3).catch(() => ({ size: 0 }));
      if (!size) throw new UserError("Gemini TTS MP3 conversion returned an empty file.", 502);
      if (size > MAX_MP3_BYTES) throw new UserError("Generated audio exceeds the file size limit.", 502);

      const mp3Buffer = await readFile(outMp3);
      if (!isMp3(mp3Buffer)) {
        throw new UserError("Gemini TTS MP3 conversion returned an invalid MP3 file.", 502);
      }

      await run(ffmpegBin, ["-v", "error", "-i", outMp3, "-f", "null", "-"], {
        timeout: Math.min(timeoutMs, 15_000),
        maxBuffer: 1024 * 1024,
      });

      return mp3Buffer;
    } catch (error) {
      if (error instanceof UserError) throw error;
      if (error?.code === "ETIMEDOUT" || error?.killed) {
        throw new UserError("Gemini TTS audio conversion timed out. Please try again.", 504);
      }
      if (error?.code === "ENOENT" && error?.path === ffmpegBin) {
        throw new UserError("Audio conversion is not available on this server.", 503);
      }
      throw new UserError("Could not process Gemini TTS audio. Please try again.", 502);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

export const synthesizeGeminiTts = createGeminiTtsGenerator();
