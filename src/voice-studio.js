// Isolated Voice Studio Phase 1 backend service:
// - Reuses existing Telegram initData auth from src/auth.js
// - Enforces server-side Owner authorization (never trusts frontend flags)
// - Persists voices, minutes ledger, usage history, and jobs under DATA_DIR/voice-studio
// - Uses CAMB.AI /tts-stream via src/camb-tts.js (zero paid storage added)
// - Prevents duplicate charging with Idempotency-Key + serialized ledger writes

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  finalizeMp3,
  getCambConfig,
  normalizeCambLanguage,
  parseVoiceId,
  probeAudioDuration,
  synthesizeCambStream,
} from "./camb-tts.js";
import { UserError } from "./errors.js";

const ALLOWED_SAMPLE_EXTS = new Map([
  [".mp3", { format: "MP3", mime: "audio/mpeg" }],
  [".wav", { format: "WAV", mime: "audio/wav" }],
  [".m4a", { format: "M4A", mime: "audio/mp4" }],
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_FILE_RE = /^[0-9a-f-]{36}\.(mp3|wav|m4a)$/;
const CHARS_PER_MINUTE_ESTIMATE = 450;
const MIN_CHARGE_MINUTES = 0.05;
const MAX_HISTORY_PER_USER = 100;
const MAX_JOBS_KEPT = 300;
const DEFAULT_SIGNED_TTL = 3600;

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const sameHex = (a, b) => a.length === b.length && timingSafeEqual(a, b);

function parseOwnerIds(env) {
  const raw = env.VOICE_STUDIO_OWNER_IDS || env.OWNER_TELEGRAM_IDS || "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s)),
  );
}

export function isVoiceStudioOwner(userId, env = process.env) {
  const owners = parseOwnerIds(env);
  if (owners.size === 0) return false; // fail closed when unset
  return owners.has(String(userId));
}

export function estimateMinutesForText(text) {
  const len = String(text || "").trim().length;
  if (len <= 0) return 0;
  return round2(Math.max(0.1, len / CHARS_PER_MINUTE_ESTIMATE));
}

export function computeChargedMinutes(durationSec, fallbackText) {
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return round2(Math.max(MIN_CHARGE_MINUTES, Math.ceil((durationSec / 60) * 100) / 100));
  }
  return round2(Math.max(MIN_CHARGE_MINUTES, estimateMinutesForText(fallbackText)));
}

function validateSampleMagic(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  if (ext === ".mp3") {
    return (
      buf.subarray(0, 3).toString("latin1") === "ID3" ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    );
  }
  if (ext === ".wav") {
    return (
      buf.subarray(0, 4).toString("latin1") === "RIFF" &&
      buf.subarray(8, 12).toString("latin1") === "WAVE"
    );
  }
  if (ext === ".m4a") {
    return buf.subarray(4, 8).toString("latin1") === "ftyp";
  }
  return false;
}

function confinePath(baseDir, filename) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, filename);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new UserError("Invalid file path.", 400);
  }
  return resolvedTarget;
}

async function atomicWriteJson(filePath, data) {
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data, null, 2), "utf8");
  await rename(tmpPath, filePath);
}

async function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

async function readBodyBuffer(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new UserError(`Request body exceeds ${Math.round(maxBytes / 1e6)} MB limit.`, 413);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const buf = await readBodyBuffer(req, maxBytes);
  if (!buf.length) return {};
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new UserError("JSON object body is required.", 400);
    }
    return parsed;
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError("Invalid JSON body.", 400);
  }
}

function sanitizeText(value, maxLen) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLen);
}

export function createVoiceStudioService({
  dataDir,
  env = process.env,
  fetchImpl = globalThis.fetch,
  execImpl,
  signingSecret,
  sendFile,
  json,
}) {
  const baseDir = path.join(dataDir, "voice-studio");
  const uploadsDir = path.join(baseDir, "uploads");
  const outputsDir = path.join(baseDir, "outputs");
  const voicesFile = path.join(baseDir, "voices.json");
  const minutesFile = path.join(baseDir, "minutes.json");
  const jobsFile = path.join(baseDir, "jobs.json");

  const secretKey = () => {
    const base = signingSecret || env.TELEGRAM_BOT_TOKEN || "voicex-local-dev-ephemeral";
    return createHmac("sha256", "VoiceXVoiceStudioFiles").update(String(base)).digest();
  };

  let voices = [];
  let ledger = {}; // userId -> { balanceMinutes, updatedAt, history: [] }
  let jobs = new Map(); // jobId -> job
  let serial = Promise.resolve();
  const inFlightJobs = new Set(); // active jobIds
  const activeExecPromises = new Map(); // jobId -> Promise (so tests can await)

  const maxSampleMb = () => {
    const n = Number(env.VOICE_STUDIO_MAX_SAMPLE_MB || 25);
    return Number.isFinite(n) && n >= 1 && n <= 50 ? n : 25;
  };

  const defaultMinutes = () => {
    const n = Number(env.VOICE_STUDIO_DEFAULT_MINUTES || 0);
    return Number.isFinite(n) && n >= 0 ? round2(n) : 0;
  };

  const runExclusive = (fn) => {
    const next = serial.then(fn, fn);
    serial = next.catch(() => {});
    return next;
  };

  function signStudioFile(kind, id, file, ttl = DEFAULT_SIGNED_TTL) {
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const payload = `${kind}/${id}/${file}/${expires}`;
    const sig = createHmac("sha256", secretKey()).update(payload).digest("hex");
    return `/voice-studio-files/${kind}/${id}/${file}?expires=${expires}&sig=${sig}`;
  }

  function verifyStudioFile(kind, id, file, query) {
    if (!["sample", "output"].includes(kind)) return false;
    if (!UUID_RE.test(id) || !SAFE_FILE_RE.test(file)) return false;
    const expires = Number(query.get("expires"));
    if (!Number.isFinite(expires) || expires <= Date.now() / 1000) return false;
    const provided = String(query.get("sig") || "");
    if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
    const payload = `${kind}/${id}/${file}/${expires}`;
    const expected = createHmac("sha256", secretKey()).update(payload).digest();
    return sameHex(expected, Buffer.from(provided, "hex"));
  }

  function ensureAccount(userId) {
    const key = String(userId);
    if (!ledger[key]) {
      ledger[key] = {
        balanceMinutes: defaultMinutes(),
        updatedAt: Date.now(),
        history: [],
      };
    }
    return ledger[key];
  }

  function publicVoice(v) {
    return {
      id: v.id,
      name: v.name,
      language: v.language,
      format: v.format,
      sizeBytes: v.sizeBytes || 0,
      durationSec: v.durationSec || 0,
      hasSample: Boolean(v.sampleFile),
      sampleUrl: v.sampleFile ? signStudioFile("sample", v.id, v.sampleFile) : null,
      cambVoiceId: v.cambVoiceId || null,
      verified: Boolean(v.cambVoiceId && v.verified),
      readyForTts: Boolean(v.cambVoiceId && v.verified),
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    };
  }

  function publicJob(j) {
    const done = j.status === "done" && Boolean(j.outputFile);
    return {
      id: j.id,
      status: j.status,
      textLength: j.textLength,
      voiceId: j.voiceId,
      voiceName: j.voiceName,
      language: j.language,
      speed: j.speed,
      pitch: j.pitch,
      durationSec: j.durationSec || 0,
      estimatedMinutes: j.estimatedMinutes || 0,
      chargedMinutes: j.chargedMinutes || 0,
      unlimitedMinutes: Boolean(j.unlimitedMinutes),
      audioUrl: done ? signStudioFile("output", j.id, j.outputFile) : null,
      downloadUrl: done ? `${signStudioFile("output", j.id, j.outputFile)}&download=1` : null,
      error: j.error || null,
      createdAt: j.createdAt,
      completedAt: j.completedAt || null,
    };
  }

  async function persistVoices() {
    await atomicWriteJson(voicesFile, voices);
  }

  async function persistLedger() {
    await atomicWriteJson(minutesFile, ledger);
  }

  async function persistJobs() {
    const sorted = [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_JOBS_KEPT);
    jobs = new Map(sorted.map((j) => [j.id, j]));
    await atomicWriteJson(jobsFile, sorted);
  }

  async function init() {
    await mkdir(uploadsDir, { recursive: true });
    await mkdir(outputsDir, { recursive: true });

    const loadedVoices = await readJsonFile(voicesFile, []);
    voices = Array.isArray(loadedVoices) ? loadedVoices : [];

    const loadedLedger = await readJsonFile(minutesFile, {});
    ledger = loadedLedger && typeof loadedLedger === "object" && !Array.isArray(loadedLedger) ? loadedLedger : {};

    const loadedJobs = await readJsonFile(jobsFile, []);
    jobs = new Map();
    let changedJobs = false;
    if (Array.isArray(loadedJobs)) {
      for (const j of loadedJobs) {
        if (!j?.id) continue;
        if (j.status === "queued" || j.status === "processing") {
          j.status = "failed";
          j.error = "Server restarted before generation completed. No minutes were deducted.";
          j.chargedMinutes = 0;
          j.completedAt = Date.now();
          changedJobs = true;
        }
        jobs.set(j.id, j);
      }
    }
    if (changedJobs) await persistJobs();
  }

  async function grantMinutes(userId, amount, reason = "owner_grant") {
    const delta = round2(Number(amount));
    if (!Number.isFinite(delta) || delta <= 0) {
      throw new UserError("Minutes amount must be a positive number.", 400);
    }
    return runExclusive(async () => {
      const acct = ensureAccount(userId);
      acct.balanceMinutes = round2(acct.balanceMinutes + delta);
      acct.updatedAt = Date.now();
      acct.history.unshift({
        id: randomUUID(),
        type: "grant",
        minutes: delta,
        reason: sanitizeText(reason, 64),
        createdAt: Date.now(),
      });
      acct.history = acct.history.slice(0, MAX_HISTORY_PER_USER);
      await persistLedger();
      return { balanceMinutes: acct.balanceMinutes };
    });
  }

  function requireOwner(user) {
    if (!isVoiceStudioOwner(user.id, env)) {
      throw new UserError("Only the VoiceX AI owner can manage Persona voices.", 403);
    }
  }

  async function processJob(job, text, cambVoiceId) {
    const outFile = `${job.id}.mp3`;
    const outPath = confinePath(outputsDir, outFile);
    try {
      await runExclusive(async () => {
        job.status = "processing";
        await persistJobs();
      });

      const synthesized = await synthesizeCambStream({
        text,
        voiceId: cambVoiceId,
        language: job.language,
        env,
        fetchImpl,
      });

      const mp3Buffer = await finalizeMp3({
        audio: synthesized.audio,
        sourceFormat: synthesized.format,
        speed: job.speed,
        pitch: job.pitch,
        ...(execImpl ? { execImpl } : {}),
      });

      await writeFile(outPath, mp3Buffer);
      const probed = await probeAudioDuration(outPath, execImpl);
      const unlimitedMinutes = isVoiceStudioOwner(job.userId, env);
      const charged = unlimitedMinutes ? 0 : computeChargedMinutes(probed, text);

      await runExclusive(async () => {
        const acct = ensureAccount(job.userId);
        // Prevent duplicate ledger deduction for the same job.
        const alreadyCharged = acct.history.some((h) => h.jobId === job.id && h.type === "usage");
        if (!alreadyCharged) {
          if (!unlimitedMinutes) {
            acct.balanceMinutes = round2(Math.max(0, acct.balanceMinutes - charged));
          }
          acct.updatedAt = Date.now();
          acct.history.unshift({
            id: randomUUID(),
            jobId: job.id,
            idempotencyKey: job.idempotencyKey || null,
            type: "usage",
            status: "done",
            voiceId: job.voiceId,
            voiceName: job.voiceName,
            textLength: job.textLength,
            durationSec: round2(probed),
            minutes: charged,
            unlimitedMinutes,
            createdAt: Date.now(),
          });
          acct.history = acct.history.slice(0, MAX_HISTORY_PER_USER);
          await persistLedger();
        }
        job.status = "done";
        job.outputFile = outFile;
        job.durationSec = round2(probed);
        job.chargedMinutes = charged;
        job.unlimitedMinutes = unlimitedMinutes;
        job.error = null;
        job.completedAt = Date.now();
        await persistJobs();
      });
    } catch (err) {
      await rm(outPath, { force: true }).catch(() => {});
      const message =
        err instanceof UserError
          ? err.message
          : "Speech generation failed. No minutes were deducted.";
      await runExclusive(async () => {
        const acct = ensureAccount(job.userId);
        const alreadyLogged = acct.history.some((h) => h.jobId === job.id);
        if (!alreadyLogged) {
          acct.history.unshift({
            id: randomUUID(),
            jobId: job.id,
            idempotencyKey: job.idempotencyKey || null,
            type: "usage_failed",
            status: "failed",
            voiceId: job.voiceId,
            voiceName: job.voiceName,
            textLength: job.textLength,
            durationSec: 0,
            minutes: 0,
            error: message.slice(0, 180),
            createdAt: Date.now(),
          });
          acct.history = acct.history.slice(0, MAX_HISTORY_PER_USER);
          await persistLedger();
        }
        job.status = "failed";
        job.outputFile = null;
        job.chargedMinutes = 0;
        job.error = message;
        job.completedAt = Date.now();
        await persistJobs();
      });
    } finally {
      inFlightJobs.delete(job.id);
      activeExecPromises.delete(job.id);
    }
  }

  async function handleFileRoute(req, res, url) {
    const match = url.pathname.match(/^\/voice-studio-files\/(sample|output)\/([0-9a-f-]{36})\/([0-9a-f-]{36}\.(?:mp3|wav|m4a))$/i);
    if (!match) return false;
    const [, kind, id, file] = match;
    if (!verifyStudioFile(kind, id, file, url.searchParams)) {
      throw new UserError("This audio link has expired.", 404);
    }

    const base = kind === "sample" ? uploadsDir : outputsDir;
    const filePath = confinePath(base, file);
    const ext = path.extname(file).toLowerCase();
    const mime =
      ext === ".wav" ? "audio/wav" : ext === ".m4a" ? "audio/mp4" : "audio/mpeg";
    const headers = {
      "Content-Type": mime,
      "Access-Control-Allow-Origin": "https://web.telegram.org",
    };

    if (url.searchParams.has("download")) {
      const downloadName = kind === "output" ? `voicex-tts-${id.slice(0, 8)}.mp3` : `voicex-sample-${id.slice(0, 8)}${ext}`;
      headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
    }
    await sendFile(req, res, filePath, headers);
    return true;
  }

  async function handleCreateVoice(req, res, url, user) {
    requireOwner(user);
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    const isJson = contentType.includes("application/json");
    const now = Date.now();
    const id = randomUUID();

    if (isJson) {
      const body = await readJsonBody(req);
      const name = sanitizeText(body.name, 60);
      if (!name) throw new UserError("Voice name is required.", 400);
      const language = normalizeCambLanguage(body.language);
      const cambVoiceId = body.cambVoiceId === undefined || body.cambVoiceId === null || body.cambVoiceId === ""
        ? null
        : parseVoiceId(body.cambVoiceId);
      if (body.cambVoiceId !== undefined && body.cambVoiceId !== null && body.cambVoiceId !== "" && !cambVoiceId) {
        throw new UserError("CAMB voice_id must be a positive integer.", 400);
      }
      const verified = Boolean(cambVoiceId && body.verified === true);
      const voice = {
        id,
        name,
        language,
        format: "CAMB",
        sizeBytes: 0,
        durationSec: 0,
        sampleFile: null,
        cambVoiceId,
        verified,
        consentAt: now,
        consentBy: user.id,
        createdAt: now,
        updatedAt: now,
      };
      await runExclusive(async () => {
        voices.unshift(voice);
        await persistVoices();
      });
      return json(res, 201, { voice: publicVoice(voice) });
    }

    // Binary sample upload (matches existing server.js streaming convention).
    const q = url.searchParams;
    const name = sanitizeText(q.get("name"), 60);
    if (!name) throw new UserError("Voice name is required.", 400);
    if (q.get("consent") !== "1") {
      throw new UserError("Confirm you own or have permission to use this voice sample.", 400);
    }

    const originalName = String(q.get("filename") || "sample.mp3");
    const ext = path.extname(originalName).toLowerCase();
    const allowed = ALLOWED_SAMPLE_EXTS.get(ext);
    if (!allowed) {
      throw new UserError("Only MP3, WAV, or M4A audio samples are allowed.", 400);
    }

    const maxBytes = maxSampleMb() * 1024 * 1024;
    if (Number(req.headers["content-length"]) > maxBytes) {
      throw new UserError(`Audio sample must be ${maxSampleMb()} MB or smaller.`, 413);
    }

    const rawCambId = q.get("cambVoiceId");
    const cambVoiceId = rawCambId ? parseVoiceId(rawCambId) : null;
    if (rawCambId && !cambVoiceId) {
      throw new UserError("CAMB voice_id must be a positive integer.", 400);
    }

    const buffer = await readBodyBuffer(req, maxBytes);
    if (!validateSampleMagic(buffer, ext)) {
      throw new UserError("Uploaded file content does not match a valid MP3, WAV, or M4A audio file.", 400);
    }

    const sampleFile = `${id}${ext}`;
    const dest = confinePath(uploadsDir, sampleFile);
    await writeFile(dest, buffer);
    const durationSec = round2(await probeAudioDuration(dest, execImpl));

    const voice = {
      id,
      name,
      language: normalizeCambLanguage(q.get("language")),
      format: allowed.format,
      sizeBytes: buffer.length,
      durationSec,
      sampleFile,
      cambVoiceId,
      verified: Boolean(cambVoiceId && q.get("verified") === "1"),
      consentAt: now,
      consentBy: user.id,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await runExclusive(async () => {
        voices.unshift(voice);
        await persistVoices();
      });
    } catch (err) {
      await rm(dest, { force: true }).catch(() => {});
      throw err;
    }
    return json(res, 201, { voice: publicVoice(voice) });
  }

  async function handleUpdateVoice(req, res, voiceId, user) {
    requireOwner(user);
    const body = await readJsonBody(req);
    const updated = await runExclusive(async () => {
      const idx = voices.findIndex((v) => v.id === voiceId);
      if (idx === -1) throw new UserError("Voice not found.", 404);
      const voice = voices[idx];

      if (body.name !== undefined) {
        const cleanName = sanitizeText(body.name, 60);
        if (!cleanName) throw new UserError("Voice name cannot be empty.", 400);
        voice.name = cleanName;
      }
      if (body.language !== undefined) {
        voice.language = normalizeCambLanguage(body.language);
      }
      if (body.cambVoiceId !== undefined) {
        if (body.cambVoiceId === null || body.cambVoiceId === "") {
          voice.cambVoiceId = null;
          voice.verified = false;
        } else {
          const parsed = parseVoiceId(body.cambVoiceId);
          if (!parsed) throw new UserError("CAMB voice_id must be a positive integer.", 400);
          voice.cambVoiceId = parsed;
        }
      }
      if (body.verified !== undefined) {
        voice.verified = Boolean(body.verified && voice.cambVoiceId);
      }
      voice.updatedAt = Date.now();
      await persistVoices();
      return voice;
    });
    return json(res, 200, { voice: publicVoice(updated) });
  }

  async function handleDeleteVoice(res, voiceId, user) {
    requireOwner(user);
    const removed = await runExclusive(async () => {
      const idx = voices.findIndex((v) => v.id === voiceId);
      if (idx === -1) throw new UserError("Voice not found.", 404);
      const [voice] = voices.splice(idx, 1);
      await persistVoices();
      return voice;
    });
    if (removed.sampleFile && SAFE_FILE_RE.test(removed.sampleFile)) {
      await rm(confinePath(uploadsDir, removed.sampleFile), { force: true }).catch(() => {});
    }
    return json(res, 200, { ok: true, id: removed.id });
  }

  async function handleGenerate(req, res, user) {
    const cfg = getCambConfig(env);
    if (!cfg.ready) {
      throw new UserError("CAMB_API_KEY is not configured on the server yet.", 503);
    }

    const body = await readJsonBody(req);
    const text = sanitizeText(body.text, 5000);
    if (!text) throw new UserError("Enter Myanmar or English text to generate speech.", 400);
    if (text.length > cfg.maxChars) {
      throw new UserError(
        `Text exceeds the configured CAMB limit (${text.length} / ${cfg.maxChars} characters).`,
        400,
      );
    }

    const speed = Math.max(-50, Math.min(50, Math.round(Number(body.speed) || 0)));
    const pitch = Math.max(-12, Math.min(12, Math.round(Number(body.pitch) || 0)));
    const voiceId = sanitizeText(body.voiceId, 64);
    const rawIdemKey = sanitizeText(req.headers["idempotency-key"] || body.idempotencyKey || "", 80);
    const textHash = createHash("sha256").update(`${voiceId}|${speed}|${pitch}|${text}`).digest("hex").slice(0, 24);

    // Resolve verified CAMB voice_id from Owner Voice Library or env-configured defaults.
    const selected = voices.find((v) => v.id === voiceId);
    if (!selected || !selected.cambVoiceId || !selected.verified) {
      throw new UserError("Select a verified Persona voice with a valid CAMB voice_id.", 400);
    }

    const estimated = estimateMinutesForText(text);
    const unlimitedMinutes = isVoiceStudioOwner(user.id, env);

    const created = await runExclusive(async () => {
      // Idempotency check prevents duplicate generation & double charging on retries/double-taps.
      if (rawIdemKey) {
        const existing = [...jobs.values()].find(
          (j) => j.userId === user.id && j.idempotencyKey === rawIdemKey,
        );
        if (existing) return { job: existing, deduplicated: true };
      }

      const duplicateInFlight = [...jobs.values()].find(
        (j) =>
          j.userId === user.id &&
          j.textHash === textHash &&
          (j.status === "queued" || j.status === "processing"),
      );
      if (duplicateInFlight) return { job: duplicateInFlight, deduplicated: true };

      const acct = ensureAccount(user.id);
      if (!unlimitedMinutes && acct.balanceMinutes < estimated) {
        throw new UserError(
          `Insufficient minutes balance (${acct.balanceMinutes} min available, ~${estimated} min needed).`,
          402,
        );
      }

      const job = {
        id: randomUUID(),
        userId: user.id,
        idempotencyKey: rawIdemKey || null,
        textHash,
        textLength: text.length,
        voiceId: selected.id,
        voiceName: selected.name,
        cambVoiceId: selected.cambVoiceId,
        language: normalizeCambLanguage(body.language || selected.language),
        speed,
        pitch,
        status: "queued",
        outputFile: null,
        durationSec: 0,
        estimatedMinutes: estimated,
        chargedMinutes: 0,
        unlimitedMinutes,
        error: null,
        createdAt: Date.now(),
        completedAt: null,
      };
      jobs.set(job.id, job);
      inFlightJobs.add(job.id);
      await persistJobs();
      return { job, deduplicated: false };
    });

    if (created.deduplicated) {
      return json(res, 200, { job: publicJob(created.job), deduplicated: true });
    }

    const promise = processJob(created.job, text, selected.cambVoiceId);
    activeExecPromises.set(created.job.id, promise);
    return json(res, 202, { job: publicJob(created.job), deduplicated: false });
  }

  async function handleApiRoute(req, res, url, user) {
    const p = url.pathname;
    if (!p.startsWith("/api/voice-studio/")) return false;
    const isGet = req.method === "GET" || req.method === "HEAD";

    if (p === "/api/voice-studio/me" && isGet) {
      const cfg = getCambConfig(env);
      const acct = await runExclusive(async () => ensureAccount(user.id));
      json(res, 200, {
        isOwner: isVoiceStudioOwner(user.id, env),
        unlimitedMinutes: isVoiceStudioOwner(user.id, env),
        minutesBalance: acct.balanceMinutes,
        maxChars: cfg.maxChars,
        cambReady: cfg.ready,
        cambState: cfg.cambState,

        model: cfg.model,
        format: cfg.format,
        maxSampleMb: maxSampleMb(),
        usageHistory: acct.history.slice(0, 20),
      });
      return true;
    }

    if (p === "/api/voice-studio/voices" && isGet) {
      json(res, 200, { voices: voices.map(publicVoice) });
      return true;
    }

    if (p === "/api/voice-studio/voices" && req.method === "POST") {
      await handleCreateVoice(req, res, url, user);
      return true;
    }

    const vm = p.match(/^\/api\/voice-studio\/voices\/([0-9a-f-]{36})$/i);
    if (vm) {
      if (req.method === "PATCH") {
        await handleUpdateVoice(req, res, vm[1], user);
        return true;
      }
      if (req.method === "DELETE") {
        await handleDeleteVoice(res, vm[1], user);
        return true;
      }
      throw new UserError("Method not allowed", 405);
    }

    if (p === "/api/voice-studio/generate" && req.method === "POST") {
      await handleGenerate(req, res, user);
      return true;
    }

    if (p === "/api/voice-studio/jobs" && isGet) {
      const list = [...jobs.values()]
        .filter((j) => j.userId === user.id)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 20)
        .map(publicJob);
      json(res, 200, { jobs: list });
      return true;
    }

    const jm = p.match(/^\/api\/voice-studio\/jobs\/([0-9a-f-]{36})$/i);
    if (jm && isGet) {
      const job = jobs.get(jm[1]);
      if (!job || job.userId !== user.id) {
        throw new UserError("Voice job not found.", 404);
      }
      json(res, 200, { job: publicJob(job) });
      return true;
    }

    throw new UserError("Not found", 404);
  }

  async function waitForIdle() {
    while (activeExecPromises.size > 0) {
      await Promise.allSettled([...activeExecPromises.values()]);
    }
  }

  return {
    init,
    handleApiRoute,
    handleFileRoute,
    grantMinutes,
    waitForIdle,
    startupSummary: () => {
  const cfg = getCambConfig(env);
  return {
    cambState: cfg.cambState,
    ownerIdsConfigured: parseOwnerIds(env).size > 0,
    model: cfg.model,
    format: cfg.format,
    maxChars: cfg.maxChars,
    defaultMinutes: defaultMinutes(),
  };
},

    stats: () => ({
      voices: voices.length,
      jobs: jobs.size,
      inFlight: inFlightJobs.size,
    }),
  };
}
