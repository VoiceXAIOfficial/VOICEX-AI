import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { checkTtsFile, signTtsFile } from "./auth.js";
import { UserError } from "./errors.js";
import {
  PREVIEW_SAMPLE_TEXT,
  convertMp3ToWav,
  validateEdgeTtsRequest,
} from "./edge-tts.js";
import { APPROVED_GEMINI_VOICES } from "./gemini-tts.js";
import { sendAudio } from "./telegram.js";

const MAX_BODY_BYTES = 24 * 1024;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PER_DAY = 10;
const DEFAULT_PREVIEW_PER_DAY = 20;
const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_PREVIEW_CACHE_MAX = 24;
const DEFAULT_RESULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_RESULTS = 100;
const DEFAULT_MAX_RESULTS_PER_USER = 5;
const DEFAULT_MAX_TOTAL_RESULT_BYTES = 200 * 1024 * 1024;
const DEFAULT_WAV_LINK_TTL_SEC = 120;
const RESULT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT_LENGTH = 5000;
const MIN_SPEED = -50;
const MAX_SPEED = 50;
const MIN_PITCH = -20;
const MAX_PITCH = 20;

export const TTS_VOICES = {
  "my-MM-ThihaNeural": { provider: "edge", gender: "male", short: "thiha", title: "VoiceX AI · Thiha" },
  "my-MM-NilarNeural": { provider: "edge", gender: "female", short: "nilar", title: "VoiceX AI · Nilar" },
  Charon: { provider: "gemini", gender: "male", short: "charon", title: "VoiceX AI · Charon" },
  Fenrir: { provider: "gemini", gender: "male", short: "fenrir", title: "VoiceX AI · Fenrir" },
  Algenib: { provider: "gemini", gender: "male", short: "algenib", title: "VoiceX AI · Algenib" },
  Zephyr: { provider: "gemini", gender: "female", short: "zephyr", title: "VoiceX AI · Zephyr" },
  Aoede: { provider: "gemini", gender: "female", short: "aoede", title: "VoiceX AI · Aoede" },
  Sulafat: { provider: "gemini", gender: "female", short: "sulafat", title: "VoiceX AI · Sulafat" },
};

const VOICE_SHORT = Object.fromEntries(Object.entries(TTS_VOICES).map(([id, meta]) => [id, meta.short]));

export function getVoiceProvider(voice) {
  return TTS_VOICES[voice]?.provider || null;
}

export function validateTtsRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new UserError("Invalid TTS request.", 400);
  }
  if (typeof input.text !== "string" || !input.text.trim()) {
    throw new UserError("စာသားထည့်ပေးပါ။", 400);
  }
  if (Array.from(input.text).length > MAX_TEXT_LENGTH) {
    throw new UserError("စာသားအရှည်ကန့်သတ်ချက် ကျော်နေပါတယ်။", 400);
  }
  const meta = Object.hasOwn(TTS_VOICES, input.voice) ? TTS_VOICES[input.voice] : null;
  if (!meta) {
    throw new UserError("ရွေးချယ်ထားသော အသံ မမှန်ပါ။", 400);
  }
  if (meta.provider === "edge") {
    const validated = validateEdgeTtsRequest(input);
    return { ...validated, provider: "edge" };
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
    provider: APPROVED_GEMINI_VOICES.has(input.voice) ? "gemini" : "edge",
  };
}

export function validateTtsPreviewRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new UserError("Invalid TTS preview request.", 400);
  }
  const mode = input.mode;
  if (mode !== "default" && mode !== "adjusted") {
    throw new UserError("Invalid preview mode.", 400);
  }
  const speed = mode === "default" ? 0 : input.speed;
  const pitch = mode === "default" ? 0 : input.pitch;
  const validated = validateTtsRequest({
    text: PREVIEW_SAMPLE_TEXT,
    voice: input.voice,
    speed,
    pitch,
  });
  return { ...validated, mode };
}

async function readJson(req) {
  const declaredLength = Number(req.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new UserError("TTS request is too large.", 413);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      req.resume();
      throw new UserError("TTS request is too large.", 413);
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new UserError("Invalid JSON request.", 400);
  }
}

function sendMp3(res, audio, extraHeaders = {}) {
  res.writeHead(200, {
    "Content-Type": "audio/mpeg",
    "Content-Length": audio.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(audio);
}

export function createEdgeTtsService({
  generate,
  geminiGenerate,
  json,
  convertToWav = convertMp3ToWav,
  sendAudioToTelegram = sendAudio,
  maxPerDay = DEFAULT_PER_DAY,
  maxPreviewPerDay = DEFAULT_PREVIEW_PER_DAY,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  previewCacheTtlMs = 0,
  previewCacheMax = DEFAULT_PREVIEW_CACHE_MAX,
  resultTtlMs = DEFAULT_RESULT_TTL_MS,
  maxResults = DEFAULT_MAX_RESULTS,
  maxResultsPerUser = DEFAULT_MAX_RESULTS_PER_USER,
  maxTotalResultBytes = DEFAULT_MAX_TOTAL_RESULT_BYTES,
  wavLinkTtlSec = DEFAULT_WAV_LINK_TTL_SEC,
  now = Date.now,
} = {}) {
  if (typeof generate !== "function" || typeof json !== "function") {
    throw new TypeError("Edge TTS service requires generator and JSON response functions.");
  }
  if (
    !Number.isInteger(maxPerDay) || maxPerDay < 1 ||
    !Number.isInteger(maxPreviewPerDay) || maxPreviewPerDay < 1 ||
    !Number.isInteger(maxConcurrent) || maxConcurrent < 1
  ) {
    throw new TypeError("Edge TTS limits must be positive integers.");
  }

  const requestsByUser = new Map();
  const previewsByUser = new Map();
  const previewCache = new Map();
  const activeByUser = new Set();
  const activeWavByUser = new Set();
  const results = new Map();
  let resultsDirPromise = null;
  let resultsDirPath = null;
  let totalResultBytes = 0;
  let active = 0;

  async function ensureResultsDir() {
    if (!resultsDirPromise) {
      resultsDirPromise = mkdtemp(path.join(os.tmpdir(), "voicex-tts-results-")).then((dir) => {
        resultsDirPath = dir;
        return dir;
      }).catch((error) => {
        resultsDirPromise = null;
        throw error;
      });
    }
    return resultsDirPromise;
  }

  async function deleteResult(id) {
    const entry = results.get(id);
    if (!entry) return;
    results.delete(id);
    totalResultBytes = Math.max(0, totalResultBytes - entry.mp3Size);
    await rm(entry.mp3Path, { force: true }).catch(() => {});
  }

  async function pruneResults(time = now()) {
    const expired = [];
    for (const [id, entry] of results) {
      if (time >= entry.expiresAt) expired.push(id);
    }
    for (const id of expired) await deleteResult(id);
  }

  async function storeResult({ userId, request, audio }) {
    const time = now();
    await pruneResults(time);

    const userEntries = [...results.values()]
      .filter((entry) => entry.userId === userId)
      .sort((a, b) => a.createdAt - b.createdAt);
    while (userEntries.length >= maxResultsPerUser) {
      const oldest = userEntries.shift();
      await deleteResult(oldest.id);
    }
    while (results.size >= maxResults || (totalResultBytes + audio.length > maxTotalResultBytes && results.size > 0)) {
      const oldestId = results.keys().next().value;
      await deleteResult(oldestId);
    }

    const dir = await ensureResultsDir();
    const id = randomUUID();
    const mp3Path = path.join(dir, `${id}.mp3`);
    await writeFile(mp3Path, audio, { mode: 0o600 });

    const voiceLabel = VOICE_SHORT[request.voice] || "tts";
    const entry = {
      id,
      userId,
      voice: request.voice,
      speed: request.speed,
      pitch: request.pitch,
      mp3Path,
      mp3Size: audio.length,
      filenameBase: `voicex-tts-${voiceLabel}-${id.slice(0, 8)}`,
      createdAt: time,
      expiresAt: time + resultTtlMs,
      sendingToTelegram: false,
      sentToTelegram: false,
    };
    results.set(id, entry);
    totalResultBytes += audio.length;
    return entry;
  }

  async function getOwnedResult(id, userId) {
    if (!RESULT_ID_RE.test(id)) throw new UserError("Generated audio not found or expired.", 404);
    await pruneResults();
    const entry = results.get(id);
    if (!entry || entry.userId !== userId) {
      throw new UserError("Generated audio not found or expired.", 404);
    }
    return entry;
  }

  function enforceRateLimit(store, userId, limit, message, time) {
    const recent = (store.get(userId) || []).filter((stamp) => time - stamp < WINDOW_MS);
    if (recent.length >= limit) {
      store.set(userId, recent);
      throw new UserError(message, 429);
    }
    return recent;
  }

  function getCachedPreview(key, time) {
    if (previewCacheTtlMs <= 0) return null;
    const entry = previewCache.get(key);
    if (!entry) return null;
    if (time >= entry.expiresAt) {
      previewCache.delete(key);
      return null;
    }
    // Refresh insertion order for simple LRU eviction.
    previewCache.delete(key);
    previewCache.set(key, entry);
    return entry.audio;
  }

  function setCachedPreview(key, audio, time) {
    if (previewCacheTtlMs <= 0) return;
    if (previewCache.has(key)) previewCache.delete(key);
    while (previewCache.size >= previewCacheMax) {
      const oldestKey = previewCache.keys().next().value;
      previewCache.delete(oldestKey);
    }
    previewCache.set(key, { audio, expiresAt: time + previewCacheTtlMs });
  }

  async function runGeneration({ userId, limitStore, limit, limitMessage, request, cacheKey }) {
    const time = now();
    const recent = enforceRateLimit(limitStore, userId, limit, limitMessage, time);

    if (cacheKey) {
      const cached = getCachedPreview(cacheKey, time);
      if (cached) {
        limitStore.set(userId, [...recent, time]);
        return cached;
      }
    }

    if (activeByUser.has(userId) || active >= maxConcurrent) {
      throw new UserError("TTS is busy. Wait for the current audio to finish.", 429);
    }

    limitStore.set(userId, [...recent, time]);
    activeByUser.add(userId);
    active++;
    try {
      const synthesize = request.provider === "gemini" && typeof geminiGenerate === "function"
        ? geminiGenerate
        : generate;
      const audio = await synthesize(request.text, request.voice, request.speed, request.pitch);
      if (!Buffer.isBuffer(audio) || audio.length === 0) {
        throw new UserError("TTS returned an empty audio file.", 502);
      }
      if (cacheKey) setCachedPreview(cacheKey, audio, now());
      return audio;
    } finally {
      activeByUser.delete(userId);
      active--;
    }
  }

  async function streamWavForResult(req, res, entry) {
    if (activeWavByUser.has(entry.userId)) {
      throw new UserError("WAV conversion is already in progress. Please wait.", 429);
    }
    activeWavByUser.add(entry.userId);
    let wav;
    try {
      wav = await convertToWav(entry.mp3Path);
      res.writeHead(200, {
        "Content-Type": "audio/wav",
        "Content-Length": wav.size,
        "Content-Disposition": `attachment; filename="${entry.filenameBase}.wav"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (req.method === "HEAD") {
        await wav.cleanup().catch(() => {});
        wav = null;
        res.end();
        return;
      }
      await pipeline(createReadStream(wav.wavPath), res).catch(() => {});
    } finally {
      activeWavByUser.delete(entry.userId);
      if (wav) await wav.cleanup().catch(() => {});
    }
  }

  async function handleFileRoute(req, res, url) {
    const match = url.pathname.match(/^\/tts-files\/([0-9a-f-]{36})\/wav$/i);
    if (!match) return false;
    if (req.method !== "GET" && req.method !== "HEAD") throw new UserError("Method not allowed", 405);

    await pruneResults();
    const entry = results.get(match[1]);
    if (!entry || !checkTtsFile(entry.id, entry.userId, url.searchParams)) {
      throw new UserError("This download link has expired.", 404);
    }
    await streamWavForResult(req, res, entry);
    return true;
  }

  async function handleApiRoute(req, res, url, user) {
    if (url.pathname === "/api/tts/generate") {
      if (req.method !== "POST") throw new UserError("Method not allowed", 405);
      const request = validateTtsRequest(await readJson(req));
      const userId = user?.id;
      if (!Number.isSafeInteger(userId)) throw new UserError("Telegram sign-in is required.", 401);

      const audio = await runGeneration({
        userId,
        limitStore: requestsByUser,
        limit: maxPerDay,
        limitMessage: "Daily TTS limit reached. Try again tomorrow.",
        request,
      });
      const entry = await storeResult({ userId, request, audio });
      sendMp3(res, audio, { "X-TTS-Result-Id": entry.id });
      return true;
    }

    if (url.pathname === "/api/tts/preview") {
      if (req.method !== "POST") throw new UserError("Method not allowed", 405);
      const request = validateTtsPreviewRequest(await readJson(req));
      const userId = user?.id;
      if (!Number.isSafeInteger(userId)) throw new UserError("Telegram sign-in is required.", 401);

      const cacheKey = `${request.voice}:${request.speed}:${request.pitch}`;
      const audio = await runGeneration({
        userId,
        limitStore: previewsByUser,
        limit: maxPreviewPerDay,
        limitMessage: "Daily preview limit reached. Try again tomorrow.",
        request,
        cacheKey,
      });
      sendMp3(res, audio);
      return true;
    }

    const resultMatch = url.pathname.match(/^\/api\/tts\/results\/([0-9a-f-]{36})\/(wav|wav-link|send)$/i);
    if (resultMatch) {
      const userId = user?.id;
      if (!Number.isSafeInteger(userId)) throw new UserError("Telegram sign-in is required.", 401);
      const [, id, action] = resultMatch;
      const entry = await getOwnedResult(id, userId);

      if (action === "wav") {
        if (req.method !== "GET" && req.method !== "HEAD") throw new UserError("Method not allowed", 405);
        await streamWavForResult(req, res, entry);
        return true;
      }

      if (action === "wav-link") {
        if (req.method !== "POST") throw new UserError("Method not allowed", 405);
        const signed = signTtsFile(entry.id, entry.userId, wavLinkTtlSec);
        json(res, 200, {
          url: signed.url,
          filename: `${entry.filenameBase}.wav`,
          expiresAt: signed.expiresAt,
        });
        return true;
      }

      if (action === "send") {
        if (req.method !== "POST") throw new UserError("Method not allowed", 405);
        if (entry.sendingToTelegram) {
          throw new UserError("Sending to Telegram is already in progress.", 409);
        }
        if (entry.sentToTelegram) {
          throw new UserError("This audio has already been sent to Telegram.", 409);
        }
        entry.sendingToTelegram = true;
        try {
          // Always send to the authenticated owner's chat ID, never trusting client input.
          const sent = await sendAudioToTelegram(entry.userId, entry.mp3Path, `${entry.filenameBase}.mp3`, {
            title: TTS_VOICES[entry.voice]?.title || "VoiceX AI · TTS",
            performer: "VoiceX AI",
            caption: "VoiceX AI · မြန်မာ TTS",
          });
          entry.sentToTelegram = true;
          json(res, 200, { ok: true, messageId: sent?.messageId ?? null });
        } finally {
          entry.sendingToTelegram = false;
        }
        return true;
      }
    }

    return false;
  }

  async function dispose() {
    results.clear();
    totalResultBytes = 0;
    const dir = resultsDirPath;
    resultsDirPath = null;
    resultsDirPromise = null;
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  return { handleApiRoute, handleFileRoute, prune: pruneResults, dispose };
}
