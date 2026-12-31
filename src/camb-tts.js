// Official CAMB.AI /tts-stream client for Voice Studio Phase 1.
// Docs: https://docs.camb.ai/api-reference/endpoint/create-tts-stream
// Keeps CAMB_API_KEY strictly server-side and respects configured account limits.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { UserError } from "./errors.js";

const execFileAsync = promisify(execFile);

export const CAMB_TTS_STREAM_URL = "https://client.camb.ai/apis/tts-stream";
export const SUPPORTED_LANGUAGES = new Set(["my-mm", "en-us"]);
export const SUPPORTED_FORMATS = new Set(["mp3", "wav"]);

const DEFAULT_MODEL = "mars-8.1-pro";
const DEFAULT_MAX_CHARS = 500;
const MIN_AUDIO_BYTES = 128;

export function getCambConfig(env = process.env) {
  const maxCharsRaw = Number(env.CAMB_TTS_MAX_CHARS || DEFAULT_MAX_CHARS);
  const maxChars = Number.isFinite(maxCharsRaw) ? Math.min(5000, Math.max(10, Math.floor(maxCharsRaw))) : DEFAULT_MAX_CHARS;
  const formatRaw = String(env.CAMB_TTS_FORMAT || "mp3").trim().toLowerCase();
  const format = SUPPORTED_FORMATS.has(formatRaw) ? formatRaw : "mp3";
  const model = String(env.CAMB_SPEECH_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const hasKey = Object.hasOwn(env, "CAMB_API_KEY") &&
  env.CAMB_API_KEY !== undefined &&
  env.CAMB_API_KEY !== null;

const trimmedKey = hasKey ? String(env.CAMB_API_KEY).trim() : "";

const cambState = !hasKey
  ? "missing"
  : trimmedKey
    ? "configured"
    : "empty_or_whitespace";

const ready = cambState === "configured";

return { ready, cambState, model, format, maxChars };
}


function redactSecrets(text) {
  return String(text || "").replace(/[A-Za-z0-9_*-]{24,}/g, "[redacted]").slice(0, 400);
}

export function isValidMp3Buffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < MIN_AUDIO_BYTES) return false;
  if (buf.subarray(0, 3).toString("latin1") === "ID3") return true;
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

export function isValidWavBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length <= 44) return false;
  return (
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WAVE"
  );
}

export function detectAudioFormat(buf) {
  if (isValidMp3Buffer(buf)) return "mp3";
  if (isValidWavBuffer(buf)) return "wav";
  return null;
}

export function normalizeCambLanguage(lang) {
  const v = String(lang || "my-mm").trim().toLowerCase();
  if (v === "en" || v === "en-us") return "en-us";
  return "my-mm";
}

export function parseVoiceId(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

/**
 * Calls CAMB.AI POST /tts-stream using server-side CAMB_API_KEY only.
 * Never retries non-transient errors (400/401/403/422) or exhausted daily quotas.
 */
export async function synthesizeCambStream({
  text,
  voiceId,
  language = "my-mm",
  speechModel,
  format,
  env = process.env,
  fetchImpl = globalThis.fetch,
  retries = 1,
  timeoutMs = 120_000,
  retryDelayMs = 2500,
}) {
  const apiKey = String(env.CAMB_API_KEY || "").trim();
  if (!apiKey) {
    throw new UserError("CAMB_API_KEY is not configured on the server.", 503);
  }

  const cfg = getCambConfig(env);
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    throw new UserError("Enter Myanmar or English text to generate speech.", 400);
  }
  if (cleanText.length > cfg.maxChars) {
    throw new UserError(
      `Text exceeds the configured CAMB limit (${cleanText.length} / ${cfg.maxChars} characters).`,
      400,
    );
  }

  const numericVoiceId = parseVoiceId(voiceId);
  if (!numericVoiceId) {
    throw new UserError("A verified positive integer CAMB voice_id is required.", 400);
  }

  const targetLang = normalizeCambLanguage(language);
  const targetModel = String(speechModel || cfg.model).trim() || DEFAULT_MODEL;
  const targetFormatRaw = String(format || cfg.format).trim().toLowerCase();
  const targetFormat = SUPPORTED_FORMATS.has(targetFormatRaw) ? targetFormatRaw : "mp3";

  // CAMB /tts-stream requires at least 3 characters.
  const paddedText = cleanText.length < 3 ? cleanText.padEnd(3, targetLang === "my-mm" ? "။" : ".") : cleanText;

  const payload = {
    text: paddedText,
    language: targetLang,
    voice_id: numericVoiceId,
    speech_model: targetModel,
    output_configuration: { format: targetFormat },
  };

  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let bodyText = "";
    try {
      const res = await fetchImpl(CAMB_TTS_STREAM_URL, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;

      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        const audio = Buffer.from(arrayBuf);
        const detected = detectAudioFormat(audio);
        if (!detected) {
          throw Object.assign(new UserError("CAMB.AI returned invalid or empty audio data.", 502), {
            upstream: 502,
            noRetry: true,
          });
        }
        return {
          audio,
          format: detected,
          contentType: detected === "mp3" ? "audio/mpeg" : "audio/wav",
          model: targetModel,
          language: targetLang,
          voiceId: numericVoiceId,
        };
      }

      bodyText = await res.text().catch(() => "");
    } catch (err) {
      if (err instanceof UserError && err.noRetry) throw err;
      bodyText = err?.message || "Network error";
    }

    if (status) {
      console.error("CAMB.AI /tts-stream", status, redactSecrets(bodyText));
    } else {
      console.error("CAMB.AI /tts-stream network failure:", redactSecrets(bodyText));
    }

    const quotaExhausted = status === 429 && /per.?day|quota|limit|insufficient|credit/i.test(bodyText);
    const retryable = !status || status >= 500 || (status === 429 && !quotaExhausted);
    if (retryable && attempt < retries) {
      await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
      continue;
    }

    let message = `CAMB.AI refused the request (HTTP ${status}).`;
    let httpCode = 502;
    if (status === 401 || status === 403) {
      message = "CAMB.AI rejected the server API key. The owner must verify CAMB_API_KEY.";
      httpCode = 502;
    } else if (status === 429) {
      message = "CAMB.AI rate or account limit reached. Try again later.";
      httpCode = 429;
    } else if (status === 422) {
      message = "CAMB.AI rejected the selected model, language, or voice_id (HTTP 422).";
      httpCode = 400;
    } else if (!status || status >= 500) {
      message = "CAMB.AI is temporarily unavailable. Try again shortly.";
      httpCode = 502;
    }

    throw Object.assign(new UserError(message, httpCode), {
      service: "CAMB.AI",
      upstream: status,
    });
  }
}

function buildAudioFilter(speed = 0, pitch = 0) {
  const filters = [];
  const clampedSpeed = Math.max(-50, Math.min(50, Number(speed) || 0));
  const clampedPitch = Math.max(-12, Math.min(12, Number(pitch) || 0));

  let tempoFactor = 1 + clampedSpeed / 100;
  if (clampedPitch !== 0) {
    // Shift pitch by +/- semitone-scaled ratio and compensate tempo.
    const pitchRatio = Math.pow(2, clampedPitch / 12);
    const sr = 44100;
    filters.push(`asetrate=${Math.round(sr * pitchRatio)}`);
    filters.push(`aresample=${sr}`);
    tempoFactor = tempoFactor / pitchRatio;
  }

  // Chain atempo stages so each stays strictly within [0.5, 2.0].
  let remaining = Math.max(0.5, Math.min(2.0, tempoFactor));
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

async function runExec(cmd, args, timeout = 60_000) {
  const { stdout } = await execFileAsync(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}

/**
 * Ensures the final output is a valid MP3 buffer, applying optional speed/pitch via ffmpeg.
 */
export async function finalizeMp3({
  audio,
  sourceFormat,
  speed = 0,
  pitch = 0,
  execImpl = runExec,
}) {
  const needsFilter = (Number(speed) || 0) !== 0 || (Number(pitch) || 0) !== 0;
  if (sourceFormat === "mp3" && !needsFilter) {
    return audio;
  }

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "vx-camb-"));
  const inFile = path.join(tmpDir, sourceFormat === "wav" ? "in.wav" : "in.mp3");
  const outFile = path.join(tmpDir, "out.mp3");
  try {
    await writeFile(inFile, audio);
    const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", inFile];
    const af = buildAudioFilter(speed, pitch);
    if (af) args.push("-filter:a", af);
    args.push("-ar", "44100", "-codec:a", "libmp3lame", "-b:a", "128k", outFile);
    await execImpl("ffmpeg", args, 60_000);
    const mp3 = await readFile(outFile);
    if (!isValidMp3Buffer(mp3)) {
      throw new UserError("Failed to encode MP3 output audio.", 502);
    }
    return mp3;
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

export async function probeAudioDuration(filePath, execImpl = runExec) {
  try {
    const out = await execImpl(
      "ffprobe",
      [
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      15_000,
    );
    const duration = Number(String(out || "").trim());
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  } catch {
    return 0;
  }
}
