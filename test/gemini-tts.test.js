import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { authenticate } from "../src/auth.js";
import { PREVIEW_SAMPLE_TEXT, convertMp3ToWav, isWavHeader } from "../src/edge-tts.js";
import { UserError } from "../src/errors.js";
import {
  APPROVED_GEMINI_VOICES,
  GEMINI_INTERACTIONS_URL,
  GEMINI_TTS_MODEL,
  buildGeminiAudioFilter,
  createGeminiTtsGenerator,
} from "../src/gemini-tts.js";
import { TTS_VOICES, createEdgeTtsService, getVoiceProvider } from "../src/tts.js";

const execFileAsync = promisify(execFile);
const BOT_TOKEN = "123456:TEST_BOT_TOKEN_FOR_GEMINI_TTS";
const USER_A = 910101;
const USER_B = 910102;

let fixtureDir;
let fixtureWav;
let fixtureMp3;

function initData(userId, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify({ id: userId, first_name: "Gemini Tester" }),
  });
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  params.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return params.toString();
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function geminiSuccessResponse(wavBuffer, mimeType = "audio/wav") {
  return new Response(
    JSON.stringify({
      id: "v1_test_interaction",
      status: "completed",
      steps: [
        {
          type: "model_output",
          content: [
            {
              type: "audio",
              mime_type: mimeType,
              data: wavBuffer.toString("base64"),
            },
          ],
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

async function listGeminiTempDirs() {
  return (await readdir(os.tmpdir())).filter((name) => name.startsWith("voicex-gemini-")).sort();
}

async function withTtsServer({ generate, geminiGenerate, sendAudioToTelegram } = {}, run) {
  const priorToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  const service = createEdgeTtsService({
    generate: generate || (async () => fixtureMp3),
    geminiGenerate: geminiGenerate || (async () => fixtureMp3),
    convertToWav: convertMp3ToWav,
    sendAudioToTelegram: sendAudioToTelegram || (async () => ({ messageId: 88 })),
    json,
  });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if ((req.method === "GET" || req.method === "HEAD") && await service.handleFileRoute(req, res, url)) return;
      if (!url.pathname.startsWith("/api/")) throw new UserError("Not found", 404);
      const user = authenticate(req);
      if (await service.handleApiRoute(req, res, url, user)) return;
      throw new UserError("Not found", 404);
    } catch (error) {
      json(res, error instanceof UserError ? error.status : 500, {
        error: error instanceof UserError ? error.message : "Server error",
      });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(baseUrl);
  } finally {
    await service.dispose();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    if (priorToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = priorToken;
  }
}

before(async () => {
  fixtureDir = await mkdtemp(path.join(os.tmpdir(), "voicex-gemini-test-"));
  const wavPath = path.join(fixtureDir, "fixture.wav");
  const mp3Path = path.join(fixtureDir, "fixture.mp3");
  await execFileAsync("ffmpeg", [
    "-v", "error",
    "-f", "lavfi",
    "-i", "sine=frequency=440:duration=0.3",
    "-acodec", "pcm_s16le",
    "-ar", "24000",
    "-ac", "1",
    wavPath,
  ]);
  await execFileAsync("ffmpeg", [
    "-v", "error",
    "-i", wavPath,
    "-codec:a", "libmp3lame",
    "-b:a", "128k",
    mp3Path,
  ]);
  fixtureWav = await readFile(wavPath);
  fixtureMp3 = await readFile(mp3Path);
});

after(async () => {
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
});

test("Voice registry contains exactly the 8 approved voices and routes providers correctly", () => {
  assert.deepEqual(Object.keys(TTS_VOICES), [
    "my-MM-ThihaNeural",
    "my-MM-NilarNeural",
    "Charon",
    "Fenrir",
    "Algenib",
    "Zephyr",
    "Aoede",
    "Sulafat",
  ]);
  assert.equal(getVoiceProvider("my-MM-ThihaNeural"), "edge");
  assert.equal(getVoiceProvider("my-MM-NilarNeural"), "edge");
  for (const v of APPROVED_GEMINI_VOICES) {
    assert.equal(getVoiceProvider(v), "gemini");
  }
  for (const unapproved of ["Kore", "Puck", "Achernar", "Algieba", "unknown"]) {
    assert.equal(getVoiceProvider(unapproved), null);
  }
});

test("Provider routing sends Edge and Gemini voices to their respective generators and rejects unapproved voices", async () => {
  const calls = [];
  await withTtsServer({
    generate: async (text, voice, speed, pitch) => {
      calls.push({ engine: "edge", voice, speed, pitch });
      return fixtureMp3;
    },
    geminiGenerate: async (text, voice, speed, pitch) => {
      calls.push({ engine: "gemini", voice, speed, pitch });
      return fixtureMp3;
    },
  }, async (baseUrl) => {
    for (const voice of Object.keys(TTS_VOICES)) {
      const res = await fetch(`${baseUrl}/api/tts/generate`, {
        method: "POST",
        headers: {
          Authorization: `tma ${initData(USER_A)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: "မင်္ဂလာပါ", voice, speed: 0, pitch: 0 }),
      });
      assert.equal(res.status, 200);
    }

    for (const badVoice of ["Kore", "Puck", "Achernar", "Algieba", "en-US-AriaNeural"]) {
      const res = await fetch(`${baseUrl}/api/tts/generate`, {
        method: "POST",
        headers: {
          Authorization: `tma ${initData(USER_A)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: "မင်္ဂလာပါ", voice: badVoice, speed: 0, pitch: 0 }),
      });
      assert.equal(res.status, 400);
    }
  });

  assert.equal(calls.filter((c) => c.engine === "edge").length, 2);
  assert.equal(calls.filter((c) => c.engine === "gemini").length, 6);
});

test("Gemini adapter calls v1beta/interactions, converts WAV to valid MP3, validates with FFmpeg, and cleans up temp files", async () => {
  const beforeDirs = await listGeminiTempDirs();
  let seenUrl = null;
  let seenHeaders = null;
  let seenBody = null;

  const synthesize = createGeminiTtsGenerator({
    apiKey: "test-secret-gemini-key",
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenHeaders = init.headers;
      seenBody = JSON.parse(init.body);
      return geminiSuccessResponse(fixtureWav);
    },
  });

  const mp3 = await synthesize("မင်္ဂလာပါ", "Charon", 15, 5);
  assert.equal(seenUrl, GEMINI_INTERACTIONS_URL);
  assert.equal(seenHeaders["x-goog-api-key"], "test-secret-gemini-key");
  assert.equal(seenBody.model, GEMINI_TTS_MODEL);
  assert.deepEqual(seenBody.generation_config.speech_config, [{ voice: "Charon" }]);
  assert.ok(Buffer.isBuffer(mp3) && mp3.length > 128);

  const probePath = path.join(fixtureDir, "converted-check.mp3");
  await (await import("node:fs/promises")).writeFile(probePath, mp3);
  await execFileAsync("ffmpeg", ["-v", "error", "-i", probePath, "-f", "null", "-"]);

  const afterDirs = await listGeminiTempDirs();
  assert.deepEqual(afterDirs, beforeDirs);
});

test("Gemini adapter handles missing key, auth errors, quota 429, API errors, and invalid WAV without leaking secrets", async () => {
  const missingKey = createGeminiTtsGenerator({ apiKey: "" });
  await assert.rejects(missingKey("မင်္ဂလာပါ", "Charon", 0, 0), { status: 503 });

  const authFail = createGeminiTtsGenerator({
    apiKey: "SECRET_KEY_12345",
    fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
  });
  await assert.rejects(authFail("မင်္ဂလာပါ", "Charon", 0, 0), (err) => {
    assert.equal(err.status, 502);
    assert.ok(!err.message.includes("SECRET_KEY_12345"));
    return true;
  });

  const quotaFail = createGeminiTtsGenerator({
    apiKey: "SECRET_KEY_12345",
    fetchImpl: async () => new Response("Resource exhausted", { status: 429 }),
  });
  await assert.rejects(quotaFail("မင်္ဂလာပါ", "Charon", 0, 0), { status: 429 });

  const upstreamFail = createGeminiTtsGenerator({
    apiKey: "SECRET_KEY_12345",
    fetchImpl: async () => new Response("Server error", { status: 500 }),
  });
  await assert.rejects(upstreamFail("မင်္ဂလာပါ", "Charon", 0, 0), { status: 502 });

  const badWav = createGeminiTtsGenerator({
    apiKey: "SECRET_KEY_12345",
    fetchImpl: async () => geminiSuccessResponse(Buffer.from("NOT_A_WAV_FILE_00000000000000000000000000000000000")),
  });
  await assert.rejects(badWav("မင်္ဂလာပါ", "Charon", 0, 0), { status: 502 });

  const badMime = createGeminiTtsGenerator({
    apiKey: "SECRET_KEY_12345",
    fetchImpl: async () => geminiSuccessResponse(fixtureWav, "text/plain"),
  });
  await assert.rejects(badMime("မင်္ဂလာပါ", "Charon", 0, 0), { status: 502 });
});

test("buildGeminiAudioFilter builds bounded speed and pitch FFmpeg filters", () => {
  assert.equal(buildGeminiAudioFilter(0, 0), "");
  assert.match(buildGeminiAudioFilter(25, 0), /atempo=1\.2500/);
  const pitchOnly = buildGeminiAudioFilter(0, 10);
  assert.match(pitchOnly, /asetrate=\d+,aresample=24000,atempo=/);
  const both = buildGeminiAudioFilter(-20, -10);
  assert.match(both, /asetrate=\d+,aresample=24000,atempo=/);
});

test("Gemini default & adjusted previews, MP3 ownership, WAV download, signed WAV link, and Telegram send work end-to-end", async () => {
  const previewCalls = [];
  const telegramCalls = [];
  await withTtsServer({
    geminiGenerate: async (text, voice, speed, pitch) => {
      previewCalls.push({ text, voice, speed, pitch });
      return fixtureMp3;
    },
    sendAudioToTelegram: async (userId, filePath, filename, meta) => {
      telegramCalls.push({ userId, filename, meta });
      return { messageId: 901 };
    },
  }, async (baseUrl) => {
    const defRes = await fetch(`${baseUrl}/api/tts/preview`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "default", voice: "Zephyr", speed: 20, pitch: 5 }),
    });
    assert.equal(defRes.status, 200);
    assert.equal(defRes.headers.get("content-type"), "audio/mpeg");

    const adjRes = await fetch(`${baseUrl}/api/tts/preview`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "adjusted", voice: "Charon", speed: 15, pitch: -4 }),
    });
    assert.equal(adjRes.status, 200);
    assert.deepEqual(previewCalls[0], { text: PREVIEW_SAMPLE_TEXT, voice: "Zephyr", speed: 0, pitch: 0 });
    assert.deepEqual(previewCalls[1], { text: PREVIEW_SAMPLE_TEXT, voice: "Charon", speed: 15, pitch: -4 });

    const genRes = await fetch(`${baseUrl}/api/tts/generate`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "မင်္ဂလာပါ", voice: "Sulafat", speed: 0, pitch: 0 }),
    });
    assert.equal(genRes.status, 200);
    const resultId = genRes.headers.get("X-TTS-Result-Id");
    assert.ok(resultId);

    // Cross-user access blocked
    const otherWav = await fetch(`${baseUrl}/api/tts/results/${resultId}/wav`, {
      headers: { Authorization: `tma ${initData(USER_B)}` },
    });
    assert.equal(otherWav.status, 404);

    // Signed WAV link & download
    const linkRes = await fetch(`${baseUrl}/api/tts/results/${resultId}/wav-link`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    });
    assert.equal(linkRes.status, 200);
    const linkData = await linkRes.json();
    assert.match(linkData.filename, /^voicex-tts-sulafat-.*\.wav$/);

    const wavRes = await fetch(`${baseUrl}${linkData.url}`);
    assert.equal(wavRes.status, 200);
    assert.equal(wavRes.headers.get("content-type"), "audio/wav");
    const wavBytes = Buffer.from(await wavRes.arrayBuffer());
    assert.ok(isWavHeader(wavBytes));

    // Telegram send & duplicate-send prevention
    const send1 = await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    });
    assert.equal(send1.status, 200);
    assert.equal(telegramCalls[0].userId, USER_A);
    assert.equal(telegramCalls[0].meta.title, "VoiceX AI · Sulafat");

    const send2 = await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    });
    assert.equal(send2.status, 409);
  });
});
