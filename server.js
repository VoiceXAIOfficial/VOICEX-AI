import { createServer } from "node:http";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { normalizeSubtitleStyle, placement } from "./public/subtitle-layout.js";
import { MAX_BLUR_REGIONS, normalizeBlurRegions } from "./public/video-editor.js";
import { authenticate, checkFile, signFile } from "./src/auth.js";
import { UserError } from "./src/errors.js";
import { convertMp3ToWav, synthesizeEdgeTts } from "./src/edge-tts.js";
import { synthesizeGeminiTts } from "./src/gemini-tts.js";
import { processVideo } from "./src/pipeline.js";
import { VOICES } from "./src/speak.js";
import { LANGUAGES } from "./src/transcribe.js";
import { sendAudio, sendVideo, setMenuButton } from "./src/telegram.js";
import { createVoiceStudioService } from "./src/voice-studio.js";
import { createEdgeTtsService } from "./src/tts.js";

const root = import.meta.dirname;
const DATA = process.env.DATA_DIR || path.join(root, "data");
const PORT = Number(process.env.PORT || 8080);
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 100);
const MAX_MINUTES = Number(process.env.MAX_MINUTES || 10);
const PER_DAY = Number(process.env.MAX_JOBS_PER_DAY || 10);
const KEEP_MS = 24 * 3600_000;
const MAX_WAITING = 5;
const KEYS = ["TELEGRAM_BOT_TOKEN", "ASSEMBLYAI_API_KEY", "GEMINI_API_KEY"];
const missing = () => KEYS.filter((k) => !process.env[k]);

const jobs = new Map();
const queue = [];
const uploading = new Set(); // user ids
const started = new Map(); // user id -> upload times, so deleting a job does not reset the daily limit
let busy = false;

const finished = (job) => job.status === "done" || job.status === "failed";
const save = (job) => writeFile(path.join(DATA, job.id, "job.json"), JSON.stringify(job)).catch((e) => console.error(e.message));
const remove = (job) => (jobs.delete(job.id), rm(path.join(DATA, job.id), { recursive: true, force: true }));

async function load() {
  await mkdir(DATA, { recursive: true });
  for (const id of await readdir(DATA)) {
    if (id === "lost+found" || id === "voice-studio") continue;
    try {
      const job = JSON.parse(await readFile(path.join(DATA, id, "job.json"), "utf8"));
      if (!finished(job)) Object.assign(job, { status: "failed", error: "The server restarted while this was processing. Upload it again." });
      jobs.set(id, job);
    } catch {
      await rm(path.join(DATA, id), { recursive: true, force: true });
    }
  }
}

async function cleanup() {
  for (const job of jobs.values()) if (finished(job) && Date.now() - job.created > KEEP_MS) await remove(job);
}

async function work() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  const dir = path.join(DATA, job.id);
  try {
    job.lines = await processVideo({ dir, ...job.options }, (status, progress, lines) => {
      Object.assign(job, { status, progress }, lines && { lines });
      save(job);
    });
    Object.assign(job, { status: "done", progress: 100 });
  } catch (err) {
    console.error(job.id, err.message);
    Object.assign(job, { status: "failed", error: err instanceof UserError ? err.message : "Processing failed. Try again or use a different video." });
  }
  await rm(path.join(dir, "input"), { force: true });
  await save(job);
  busy = false;
  work();
}

function json(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function view(job) {
  const { user, ...rest } = job;
  if (job.status !== "done") return rest;

  const files = {
    video: signFile(job.id, "dubbed.mp4"),
    srt: signFile(job.id, "subtitles.srt"),
    vtt: signFile(job.id, "subtitles.vtt")
  };

  if (existsSync(path.join(DATA, job.id, "dub.wav"))) {
    files.dub = signFile(job.id, "dub.wav");
  }

  return { ...rest, files };
}

async function upload(req, res, url, user) {
  if (missing().length) throw new UserError("The app is not fully set up yet. The owner needs to add its API keys.", 503);
  const mine = [...jobs.values()].filter((j) => j.user === user.id);
  if (uploading.has(user.id) || mine.some((j) => !finished(j))) throw new UserError("Wait for your current video to finish first.", 429);
  const recent = (started.get(user.id) || []).filter((t) => Date.now() - t < KEEP_MS);
  if (recent.length >= PER_DAY) throw new UserError(`You can process ${PER_DAY} videos a day. Try again tomorrow.`, 429);
  if (queue.length + uploading.size >= MAX_WAITING) throw new UserError("The server is busy. Try again in a few minutes.", 429);
  const tooBig = `Videos can be up to ${MAX_MB} MB.`;
  if (Number(req.headers["content-length"]) > MAX_MB * 1e6) throw new UserError(tooBig, 413);

  const id = randomUUID();
  const dir = path.join(DATA, id);
  const q = url.searchParams;
  let blurRegions = [];
  if (q.has("blur")) {
    try {
      blurRegions = JSON.parse(q.get("blur"));
    } catch {
      throw new UserError("Video editor settings are invalid.");
    }
    if (!Array.isArray(blurRegions)) throw new UserError("Video editor settings are invalid.");
    if (blurRegions.length > MAX_BLUR_REGIONS) throw new UserError(`You can add up to ${MAX_BLUR_REGIONS} blur areas.`);
  }
  blurRegions = normalizeBlurRegions(blurRegions);
  uploading.add(user.id);
  try {
    await mkdir(dir);
    let size = 0;
    const limit = new Transform({
      transform(chunk, _, done) {
        size += chunk.length;
        done(size > MAX_MB * 1e6 ? new UserError(tooBig, 413) : null, chunk);
      },
    });
    await pipeline(req, limit, createWriteStream(path.join(dir, "input")));
    const job = {
      id,
      user: user.id,
      created: Date.now(),
      name: (q.get("name") || "video").slice(0, 120),
      status: "queued",
      progress: 0,
      options: {
        voice: Object.hasOwn(VOICES, q.get("voice")) ? q.get("voice") : "female",
        language: LANGUAGES.has(q.get("language")) ? q.get("language") : "auto",
        background: { off: 0, low: 0.1, medium: 0.25 }[q.get("background")] ?? 0.1,
        burn: q.get("burn") !== "0",
        subtitle: {
          ...placement(
            q.get("sx"),
            q.get("sy"),
            q.get("size"),
            q.get("sw"),
            q.get("align"),
            q.get("sh"),
            q.get("position"),
            q.get("visible"),
            q.get("fontScale"),
          ),
          style: normalizeSubtitleStyle(q.get("style")),
        },
        blurRegions,
      },
    };
    jobs.set(id, job);
    started.set(user.id, [...recent, job.created]);
    await save(job);
    queue.push(job);
    work();
    json(res, 201, { id });
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  } finally {
    uploading.delete(user.id);
  }
}

/** Serve a file, honouring Range so video players can seek. */
async function sendFile(req, res, file, headers) {
  let size;
  try {
    ({ size } = await stat(file));
  } catch {
    return json(res, 404, { error: "Not found" });
  }
  Object.assign(headers, { "Accept-Ranges": "bytes", "Cache-Control": "no-cache" });
  let start = 0;
  let end = size - 1;
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else start = Math.max(size - Number(range[2]), 0);
    if (start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return res.end();
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = end - start + 1;
  res.writeHead(headers["Content-Range"] ? 206 : 200, headers);
  if (req.method === "HEAD") return res.end();
  await pipeline(createReadStream(file, { start, end }), res).catch(() => {});
}

const PAGES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/subtitle-layout.js": ["subtitle-layout.js", "text/javascript; charset=utf-8"],
  "/tts-studio.js": ["tts-studio.js", "text/javascript; charset=utf-8"],
  "/video-editor.js": ["video-editor.js", "text/javascript; charset=utf-8"],
  "/voice-studio.js": ["voice-studio.js", "text/javascript; charset=utf-8"],
  // The export's own font, so the preview has the same letter shapes and widths.
  "/myanmar.ttf": [process.env.SUBTITLE_FONT || "/usr/share/fonts/truetype/noto/NotoSansMyanmar-Regular.ttf", "font/ttf"],
};
const OUTPUTS = {
  "dubbed.mp4": ["video/mp4", ".myanmar.mp4"],
  "subtitles.srt": ["application/x-subrip; charset=utf-8", ".my.srt"],
  "subtitles.vtt": ["text/vtt; charset=utf-8", ".my.vtt"],
"dub.wav": ["audio/wav", ".my.dub.wav"],
};

async function route(req, res) {
  const url = new URL(req.url, "http://localhost");
  const get = req.method === "GET" || req.method === "HEAD";
  if (get && Object.hasOwn(PAGES, url.pathname)) {
    const [file, type] = PAGES[url.pathname];
    return sendFile(req, res, path.resolve(root, "public", file), { "Content-Type": type });
  }
  if (get && url.pathname === "/health") return json(res, 200, { ok: true });

  const f = url.pathname.match(/^\/files\/([0-9a-f-]{36})\/([\w.]+)$/);
  if (get && f) {
    const job = jobs.get(f[1]);
    if (!job || !Object.hasOwn(OUTPUTS, f[2]) || !checkFile(f[1], f[2], url.searchParams)) throw new UserError("This link has expired.", 404);
    const [type, suffix] = OUTPUTS[f[2]];
    const headers = { "Content-Type": type, "Access-Control-Allow-Origin": "https://web.telegram.org" };
    if (url.searchParams.has("download")) headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(path.parse(job.name).name + suffix)}`;
    return sendFile(req, res, path.join(DATA, job.id, f[2]), headers);
  }

  if (get && (await voiceStudio.handleFileRoute(req, res, url))) return;
  if (get && (await edgeTts.handleFileRoute(req, res, url))) return;
  if (!url.pathname.startsWith("/api/")) throw new UserError("Not found", 404);
  const user = authenticate(req); // every API call needs a valid Telegram sign-in
  if (await voiceStudio.handleApiRoute(req, res, url, user)) return;
  if (await edgeTts.handleApiRoute(req, res, url, user)) return;

  if (url.pathname === "/api/me" && get) {
    return json(res, 200, { name: user.first_name, ready: !missing().length, maxMb: MAX_MB, maxMinutes: MAX_MINUTES });
  }
  if (url.pathname === "/api/jobs" && req.method === "POST") return upload(req, res, url, user);
  if (url.pathname === "/api/jobs" && get) {
    const list = [...jobs.values()].filter((j) => j.user === user.id).sort((a, b) => b.created - a.created);
    return json(res, 200, list.map(({ id, name, status, created }) => ({ id, name, status, created })));
  }
  const m = url.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})(\/send)?$/);
  const job = m && jobs.get(m[1]);
  if (!job || job.user !== user.id) throw new UserError("Not found. Results are kept for 24 hours.", 404);
  if (!m[2] && get) return json(res, 200, view(job));
  if (!m[2] && req.method === "DELETE") {
    if (!finished(job)) throw new UserError("Wait for it to finish before deleting it.", 409);
    await remove(job);
    return json(res, 200, { ok: true });
  }
  if (m[2] && req.method === "POST") {
    if (job.status !== "done") throw new UserError("That video is not ready yet.", 409);
    await sendVideo(user.id, path.join(DATA, job.id, "dubbed.mp4"), `${path.parse(job.name).name}.myanmar.mp4`);
    return json(res, 200, { ok: true });
  }
  throw new UserError("Method not allowed", 405);
}

const voiceStudio = createVoiceStudioService({ dataDir: DATA, sendFile, json });
const edgeTts = createEdgeTtsService({
  generate: synthesizeEdgeTts,
  geminiGenerate: synthesizeGeminiTts,
  convertToWav: convertMp3ToWav,
  sendAudioToTelegram: sendAudio,
  previewCacheTtlMs: 15 * 60_000,
  json,
});
await voiceStudio.init();
await load();
await cleanup();
setInterval(cleanup, 3600_000).unref();
setInterval(() => { void edgeTts.prune(); }, 10 * 60_000).unref();

const server = createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (err) {
    const known = err instanceof UserError;
    if (!known) console.error(err);
    if (res.headersSent || res.destroyed) return;
    res.setHeader("Connection", "close");
    json(res, known ? err.status : 500, { error: known ? err.message : "Server error" });
    req.resume();
  }
});
server.requestTimeout = 30 * 60_000; // slow uploads
server.listen(PORT, "0.0.0.0", () => {
  console.log(`VoiceX AI on :${PORT}`);
  if (missing().length) console.warn("Missing variables:", missing().join(", "));
  console.log("Voice Studio readiness:", JSON.stringify(voiceStudio.startupSummary()));

  if (process.env.APP_URL && process.env.TELEGRAM_BOT_TOKEN) setMenuButton(process.env.APP_URL).catch((e) => console.error(e.message));
});
