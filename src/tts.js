import { UserError } from "./errors.js";
import { validateEdgeTtsRequest } from "./edge-tts.js";

const MAX_BODY_BYTES = 24 * 1024;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PER_DAY = 10;
const DEFAULT_MAX_CONCURRENT = 2;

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

export function createEdgeTtsService({
  generate,
  json,
  maxPerDay = DEFAULT_PER_DAY,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  now = Date.now,
} = {}) {
  if (typeof generate !== "function" || typeof json !== "function") {
    throw new TypeError("Edge TTS service requires generator and JSON response functions.");
  }
  if (!Number.isInteger(maxPerDay) || maxPerDay < 1 || !Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new TypeError("Edge TTS limits must be positive integers.");
  }

  const requestsByUser = new Map();
  const activeByUser = new Set();
  let active = 0;

  async function handleApiRoute(req, res, url, user) {
    if (url.pathname !== "/api/tts/generate") return false;
    if (req.method !== "POST") throw new UserError("Method not allowed", 405);

    const request = validateEdgeTtsRequest(await readJson(req));
    const userId = user?.id;
    if (!Number.isSafeInteger(userId)) throw new UserError("Telegram sign-in is required.", 401);

    const time = now();
    const recent = (requestsByUser.get(userId) || []).filter((stamp) => time - stamp < WINDOW_MS);
    if (recent.length >= maxPerDay) {
      requestsByUser.set(userId, recent);
      throw new UserError("Daily TTS limit reached. Try again tomorrow.", 429);
    }
    if (activeByUser.has(userId) || active >= maxConcurrent) {
      throw new UserError("TTS is busy. Wait for the current audio to finish.", 429);
    }

    requestsByUser.set(userId, [...recent, time]);
    activeByUser.add(userId);
    active++;
    try {
      const audio = await generate(request.text, request.voice, request.speed, request.pitch);
      if (!Buffer.isBuffer(audio) || audio.length === 0) {
        throw new UserError("Edge TTS returned an empty audio file.", 502);
      }
      res.writeHead(200, {
        "Content-Type": "audio/mpeg",
        "Content-Length": audio.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(audio);
    } finally {
      activeByUser.delete(userId);
      active--;
    }
    return true;
  }

  return { handleApiRoute };
}
