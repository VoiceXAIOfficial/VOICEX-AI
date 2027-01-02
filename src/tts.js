import { UserError } from "./errors.js";
import { validateEdgeTtsPreviewRequest, validateEdgeTtsRequest } from "./edge-tts.js";

const MAX_BODY_BYTES = 24 * 1024;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PER_DAY = 10;
const DEFAULT_PREVIEW_PER_DAY = 20;
const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_PREVIEW_CACHE_MAX = 24;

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

function sendMp3(res, audio) {
  res.writeHead(200, {
    "Content-Type": "audio/mpeg",
    "Content-Length": audio.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(audio);
}

export function createEdgeTtsService({
  generate,
  json,
  maxPerDay = DEFAULT_PER_DAY,
  maxPreviewPerDay = DEFAULT_PREVIEW_PER_DAY,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  previewCacheTtlMs = 0,
  previewCacheMax = DEFAULT_PREVIEW_CACHE_MAX,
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
  let active = 0;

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
      const audio = await generate(request.text, request.voice, request.speed, request.pitch);
      if (!Buffer.isBuffer(audio) || audio.length === 0) {
        throw new UserError("Edge TTS returned an empty audio file.", 502);
      }
      if (cacheKey) setCachedPreview(cacheKey, audio, now());
      return audio;
    } finally {
      activeByUser.delete(userId);
      active--;
    }
  }

  async function handleApiRoute(req, res, url, user) {
    if (url.pathname === "/api/tts/generate") {
      if (req.method !== "POST") throw new UserError("Method not allowed", 405);
      const request = validateEdgeTtsRequest(await readJson(req));
      const userId = user?.id;
      if (!Number.isSafeInteger(userId)) throw new UserError("Telegram sign-in is required.", 401);

      const audio = await runGeneration({
        userId,
        limitStore: requestsByUser,
        limit: maxPerDay,
        limitMessage: "Daily TTS limit reached. Try again tomorrow.",
        request,
      });
      sendMp3(res, audio);
      return true;
    }

    if (url.pathname === "/api/tts/preview") {
      if (req.method !== "POST") throw new UserError("Method not allowed", 405);
      const request = validateEdgeTtsPreviewRequest(await readJson(req));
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

    return false;
  }

  return { handleApiRoute };
}
