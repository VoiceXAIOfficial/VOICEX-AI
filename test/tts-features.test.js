import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { authenticate } from "../src/auth.js";
import {
  PREVIEW_SAMPLE_TEXT,
  convertMp3ToWav,
  createMp3ToWavConverter,
  isWavHeader,
} from "../src/edge-tts.js";
import { UserError } from "../src/errors.js";
import { sendAudio } from "../src/telegram.js";
import { createEdgeTtsService } from "../src/tts.js";

const execFileAsync = promisify(execFile);
const BOT_TOKEN = "987654:TEST_BOT_TOKEN_FOR_TTS_FEATURES";
const USER_A = 900101;
const USER_B = 900102;
const validGenerate = {
  text: "မင်္ဂလာပါ VoiceX AI",
  voice: "my-MM-ThihaNeural",
  speed: 10,
  pitch: 3,
};

let fixtureDir;
let fixtureMp3;
let fixture;

function initData(userId, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify({ id: userId, first_name: "TTS Tester" }),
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

async function listTemp(prefix, dir = os.tmpdir()) {
  return (await readdir(dir)).filter((name) => name.startsWith(prefix)).sort();
}

async function withIsolatedTmpdir(run) {
  const priorTmpdir = process.env.TMPDIR;
  const isolatedRoot = await mkdtemp(path.join(os.tmpdir(), "voicex-tts-iso-"));
  process.env.TMPDIR = isolatedRoot;
  try {
    await run(isolatedRoot);
  } finally {
    if (priorTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = priorTmpdir;
    await rm(isolatedRoot, { recursive: true, force: true });
  }
}

async function withTtsServer(options = {}, run) {
  const priorToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  const service = createEdgeTtsService({
    generate: async () => fixture,
    convertToWav: convertMp3ToWav,
    sendAudioToTelegram: async () => ({ messageId: 77 }),
    json,
    ...options,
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
    await run(baseUrl, service);
  } finally {
    await service.dispose();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    if (priorToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = priorToken;
  }
}

async function generateAudio(baseUrl, userId = USER_A, body = validGenerate) {
  const res = await fetch(`${baseUrl}/api/tts/generate`, {
    method: "POST",
    headers: {
      Authorization: `tma ${initData(userId)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return res;
}

async function previewAudio(baseUrl, body, userId = USER_A, authHeader) {
  const headers = { "Content-Type": "application/json" };
  if (authHeader !== null) {
    headers.Authorization = authHeader ?? `tma ${initData(userId)}`;
  }
  return fetch(`${baseUrl}/api/tts/preview`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

before(async () => {
  fixtureDir = await mkdtemp(path.join(os.tmpdir(), "voicex-tts-features-test-"));
  fixtureMp3 = path.join(fixtureDir, "sample.mp3");
  await execFileAsync("ffmpeg", [
    "-v", "error",
    "-f", "lavfi",
    "-i", "sine=frequency=520:duration=0.35",
    "-codec:a", "libmp3lame",
    "-ar", "24000",
    "-ac", "1",
    "-q:a", "9",
    fixtureMp3,
  ]);
  fixture = await readFile(fixtureMp3);
});

after(async () => {
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
});

test("default previews work for Thiha and Nilar with fixed sample text and default speed/pitch", async () => {
  const calls = [];
  await withTtsServer({
    generate: async (text, voice, speed, pitch) => {
      calls.push({ text, voice, speed, pitch });
      return fixture;
    },
  }, async (baseUrl) => {
    // 1. Thiha default preview (forces speed=0, pitch=0 and ignores client text)
    const thiha = await previewAudio(baseUrl, {
      mode: "default",
      voice: "my-MM-ThihaNeural",
      speed: 25,
      pitch: -10,
      text: "should be ignored",
    });
    assert.equal(thiha.status, 200);
    assert.equal(thiha.headers.get("content-type"), "audio/mpeg");
    assert.equal(thiha.headers.get("cache-control"), "no-store");
    assert.deepEqual(Buffer.from(await thiha.arrayBuffer()), fixture);

    // 2. Nilar default preview
    const nilar = await previewAudio(baseUrl, {
      mode: "default",
      voice: "my-MM-NilarNeural",
    });
    assert.equal(nilar.status, 200);
    assert.equal(nilar.headers.get("content-type"), "audio/mpeg");
    assert.deepEqual(Buffer.from(await nilar.arrayBuffer()), fixture);

    assert.deepEqual(calls, [
      { text: PREVIEW_SAMPLE_TEXT, voice: "my-MM-ThihaNeural", speed: 0, pitch: 0 },
      { text: PREVIEW_SAMPLE_TEXT, voice: "my-MM-NilarNeural", speed: 0, pitch: 0 },
    ]);
  });
});

test("adjusted previews apply validated speed and pitch for both voices and reject invalid settings", async () => {
  const calls = [];
  await withTtsServer({
    generate: async (text, voice, speed, pitch) => {
      calls.push({ text, voice, speed, pitch });
      return fixture;
    },
  }, async (baseUrl) => {
    // 3. Adjusted speed preview
    const speedRes = await previewAudio(baseUrl, {
      mode: "adjusted",
      voice: "my-MM-ThihaNeural",
      speed: 25,
      pitch: 0,
    });
    assert.equal(speedRes.status, 200);

    // 4. Adjusted pitch preview
    const pitchRes = await previewAudio(baseUrl, {
      mode: "adjusted",
      voice: "my-MM-NilarNeural",
      speed: -15,
      pitch: -8,
    });
    assert.equal(pitchRes.status, 200);

    assert.deepEqual(calls, [
      { text: PREVIEW_SAMPLE_TEXT, voice: "my-MM-ThihaNeural", speed: 25, pitch: 0 },
      { text: PREVIEW_SAMPLE_TEXT, voice: "my-MM-NilarNeural", speed: -15, pitch: -8 },
    ]);

    // Invalid preview inputs
    for (const bad of [
      { mode: "unknown", voice: "my-MM-ThihaNeural" },
      { mode: "adjusted", voice: "en-US-AriaNeural", speed: 0, pitch: 0 },
      { mode: "adjusted", voice: "my-MM-ThihaNeural", speed: 12, pitch: 0 },
      { mode: "adjusted", voice: "my-MM-ThihaNeural", speed: 0, pitch: 25 },
    ]) {
      assert.equal((await previewAudio(baseUrl, bad)).status, 400);
    }

    // 12. Unauthorized preview access
    assert.equal((await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" }, USER_A, null)).status, 401);
    assert.equal((await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" }, USER_A, "tma bad")).status, 401);
  });
});

test("preview failures return errors and repeated preview requests respect rate limits, cache, and shared concurrency", async () => {
  // 5. Preview failure returns error (and does not cache failure)
  let shouldFail = true;
  await withTtsServer({
    previewCacheTtlMs: 60_000,
    generate: async () => {
      if (shouldFail) throw new UserError("Edge TTS is temporarily unavailable. Please try again.", 502);
      return fixture;
    },
  }, async (baseUrl) => {
    const failed = await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" });
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).error, /temporarily unavailable/);
    shouldFail = false;
    const recovered = await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" });
    assert.equal(recovered.status, 200);
  });

  // 6. Repeated preview requests: cache avoids redundant Edge calls while rate limit still applies
  let genCount = 0;
  await withTtsServer({
    previewCacheTtlMs: 60_000,
    maxPreviewPerDay: 2,
    generate: async () => {
      genCount++;
      return fixture;
    },
  }, async (baseUrl) => {
    assert.equal((await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" })).status, 200);
    assert.equal((await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" })).status, 200);
    assert.equal(genCount, 1);
    const limited = await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" });
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).error, /Daily preview limit/);
  });

  // Shared concurrency lock blocks preview while generation is running for same user
  let started;
  let release;
  const entered = new Promise((resolve) => { started = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  await withTtsServer({
    maxConcurrent: 2,
    generate: async () => {
      started();
      await gate;
      return fixture;
    },
  }, async (baseUrl) => {
    const genPromise = generateAudio(baseUrl, USER_A);
    await entered;
    const concurrentPreview = await previewAudio(baseUrl, { mode: "default", voice: "my-MM-ThihaNeural" }, USER_A);
    assert.equal(concurrentPreview.status, 429);
    release();
    assert.equal((await genPromise).status, 200);
  });
});

test("WAV conversion produces real valid PCM WAV, uses audio/wav MIME, enforces auth and cleans up temp files", async () => {
  await withIsolatedTmpdir(async (tmpRoot) => {
    await withTtsServer({}, async (baseUrl) => {
      const genRes = await generateAudio(baseUrl, USER_A);
      assert.equal(genRes.status, 200);
      const resultId = genRes.headers.get("x-tts-result-id");
      assert.match(resultId, /^[0-9a-f-]{36}$/i);
      assert.deepEqual(Buffer.from(await genRes.arrayBuffer()), fixture);
      assert.equal((await listTemp("voicex-tts-results-", tmpRoot)).length, 1);

      // 9. Direct authenticated WAV endpoint rejects unauthenticated and cross-user access
      assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/wav`)).status, 401);
      assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/wav`, {
        headers: { Authorization: `tma ${initData(USER_B)}` },
      })).status, 404);
      assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/wav-link`, {
        method: "POST",
        headers: { Authorization: `tma ${initData(USER_B)}` },
      })).status, 404);

      // 7 & 8. Direct WAV download returns valid RIFF/WAVE bytes with correct MIME and .wav filename
      const wavRes = await fetch(`${baseUrl}/api/tts/results/${resultId}/wav`, {
        headers: { Authorization: `tma ${initData(USER_A)}` },
      });
      assert.equal(wavRes.status, 200);
      assert.equal(wavRes.headers.get("content-type"), "audio/wav");
      assert.equal(wavRes.headers.get("cache-control"), "no-store");
      assert.equal(wavRes.headers.get("x-content-type-options"), "nosniff");
      assert.match(wavRes.headers.get("content-disposition"), /^attachment; filename="voicex-tts-thiha-[0-9a-f]{8}\.wav"$/i);
      const wavBytes = Buffer.from(await wavRes.arrayBuffer());
      assert.ok(wavBytes.length > 44);
      assert.equal(isWavHeader(wavBytes), true);
      assert.notDeepEqual(wavBytes.subarray(0, 3), Buffer.from("ID3"));

      // Verify FFmpeg itself decodes the returned WAV cleanly
      const checkWav = path.join(fixtureDir, "verified.wav");
      await writeFile(checkWav, wavBytes);
      await execFileAsync("ffmpeg", ["-v", "error", "-i", checkWav, "-f", "null", "-"]);

      // 9. Short-lived signed ticket works for iPhone Telegram WebView and rejects tampering
      const linkRes = await fetch(`${baseUrl}/api/tts/results/${resultId}/wav-link`, {
        method: "POST",
        headers: { Authorization: `tma ${initData(USER_A)}` },
      });
      assert.equal(linkRes.status, 200);
      const linkData = await linkRes.json();
      assert.match(linkData.url, /^\/tts-files\/[0-9a-f-]{36}\/wav\?expires=\d+&sig=[0-9a-f]{64}$/i);
      assert.match(linkData.filename, /\.wav$/);

      const signedRes = await fetch(`${baseUrl}${linkData.url}`);
      assert.equal(signedRes.status, 200);
      assert.equal(signedRes.headers.get("content-type"), "audio/wav");
      assert.equal(isWavHeader(Buffer.from(await signedRes.arrayBuffer())), true);

      const tampered = linkData.url.replace(/sig=[0-9a-f]{4}/i, "sig=0000");
      assert.equal((await fetch(`${baseUrl}${tampered}`)).status, 404);
      assert.equal((await fetch(`${baseUrl}/tts-files/${resultId}/wav`)).status, 404);

      // HEAD works cleanly and still cleans up temp dir
      const headRes = await fetch(`${baseUrl}${linkData.url}`, { method: "HEAD" });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get("content-type"), "audio/wav");

      // 14. Temporary WAV files cleaned immediately after each request
      assert.deepEqual(await listTemp("voicex-wav-", tmpRoot), []);
    });

    // 14. Temporary results dir cleaned on dispose
    assert.deepEqual(await listTemp("voicex-tts-results-", tmpRoot), []);
  });
});

test("WAV converter cleans up temp files on invalid output and timeout", async () => {
  await withIsolatedTmpdir(async (tmpRoot) => {
    const badConverter = createMp3ToWavConverter({
      ffmpegBin: "/mock/ffmpeg",
      run: async (_cmd, args) => {
        await writeFile(args.at(-1), Buffer.alloc(128, 0x41));
      },
    });
    await assert.rejects(badConverter(fixtureMp3), { status: 502 });
    assert.deepEqual(await listTemp("voicex-wav-", tmpRoot), []);

    const timeoutConverter = createMp3ToWavConverter({
      ffmpegBin: "/mock/ffmpeg",
      run: async () => {
        const err = new Error("timed out");
        err.code = "ETIMEDOUT";
        err.killed = true;
        throw err;
      },
    });
    await assert.rejects(timeoutConverter(fixtureMp3), { status: 504 });
    assert.deepEqual(await listTemp("voicex-wav-", tmpRoot), []);
  });
});

test("expired TTS results are removed and cannot be accessed", async () => {
  let clock = 1_700_000_000_000;
  await withTtsServer({
    resultTtlMs: 1000,
    now: () => clock,
  }, async (baseUrl, service) => {
    const genRes = await generateAudio(baseUrl, USER_A);
    assert.equal(genRes.status, 200);
    const resultId = genRes.headers.get("x-tts-result-id");

    clock += 2000;
    await service.prune(clock);
    assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/wav`, {
      headers: { Authorization: `tma ${initData(USER_A)}` },
    })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    })).status, 404);
  });
});

test("Telegram send sends only to authenticated owner, prevents duplicates, and blocks cross-user/unauth access", async () => {
  const sentCalls = [];
  let shouldFail = false;
  let releaseSend;
  let enteredSend;

  await withTtsServer({
    sendAudioToTelegram: async (chatId, filePath, filename, meta) => {
      sentCalls.push({ chatId, filePath, filename, meta });
      if (enteredSend) {
        enteredSend();
        await releaseSend;
      }
      if (shouldFail) {
        throw new UserError("Press Start in the bot's chat first, then try again.", 502);
      }
      return { messageId: 1234 };
    },
  }, async (baseUrl) => {
    const genRes = await generateAudio(baseUrl, USER_A, {
      ...validGenerate,
      voice: "my-MM-NilarNeural",
    });
    assert.equal(genRes.status, 200);
    const resultId = genRes.headers.get("x-tts-result-id");

    // 12. Unauthorized send
    assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, { method: "POST" })).status, 401);

    // 13. Cross-user send attempt (even passing victim/spoofed chat_id in body)
    assert.equal((await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: {
        Authorization: `tma ${initData(USER_B)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ chat_id: USER_A, userId: USER_A }),
    })).status, 404);
    assert.equal(sentCalls.length, 0);

    // 11. Failure allows retry later
    shouldFail = true;
    const failed = await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: {
        Authorization: `tma ${initData(USER_A)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ chat_id: USER_B }), // ignored!
    });
    assert.equal(failed.status, 502);
    assert.equal(sentCalls.at(-1).chatId, USER_A); // strictly verified owner

    // 10. Concurrent duplicate send blocked with 409, then confirmed success blocks repeat send with 409
    shouldFail = false;
    let markEntered;
    const waitEntered = new Promise((resolve) => { markEntered = resolve; });
    enteredSend = markEntered;
    releaseSend = new Promise((resolve) => {
      setTimeout(resolve, 60);
    });
    const first = fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    });
    await waitEntered;
    const dupConcurrent = await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    });
    assert.equal(dupConcurrent.status, 409);

    const okRes = await first;
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true, messageId: 1234 });

    // Already sent blocks duplicate send
    const dupAfter = await fetch(`${baseUrl}/api/tts/results/${resultId}/send`, {
      method: "POST",
      headers: { Authorization: `tma ${initData(USER_A)}` },
    });
    assert.equal(dupAfter.status, 409);
  });
});

test("telegram.sendAudio uses Bot API sendAudio and never leaks bot token on errors", async () => {
  const priorToken = process.env.TELEGRAM_BOT_TOKEN;
  const priorFetch = globalThis.fetch;
  const priorConsoleError = console.error;
  const logs = [];
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  console.error = (...args) => logs.push(args.join(" "));

  try {
    // Success path
    globalThis.fetch = async (url, init) => {
      assert.equal(url, `https://api.telegram.org/bot${BOT_TOKEN}/sendAudio`);
      assert.equal(init.method, "POST");
      assert.equal(init.body instanceof FormData, true);
      assert.equal(init.body.get("chat_id"), String(USER_A));
      const audioBlob = init.body.get("audio");
      assert.equal(audioBlob.type, "audio/mpeg");
      assert.deepEqual(Buffer.from(await audioBlob.arrayBuffer()), fixture);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 555 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    const ok = await sendAudio(USER_A, fixtureMp3, "voicex-tts-thiha-test.mp3", { title: "VoiceX AI · Thiha" });
    assert.deepEqual(ok, { messageId: 555 });

    // 403 permission error redacts bot token if echoed in description
    globalThis.fetch = async () => new Response(JSON.stringify({
      ok: false,
      error_code: 403,
      description: `Forbidden: bot was blocked by the user (${BOT_TOKEN})`,
    }), { status: 403, headers: { "Content-Type": "application/json" } });
    await assert.rejects(sendAudio(USER_A, fixtureMp3, "test.mp3"), { status: 502, message: /Press Start/ });
    assert.equal(logs.join("\n").includes(BOT_TOKEN), false);

    // 429 rate limit
    globalThis.fetch = async () => new Response(JSON.stringify({
      ok: false,
      error_code: 429,
      description: "Too Many Requests",
    }), { status: 429, headers: { "Content-Type": "application/json" } });
    await assert.rejects(sendAudio(USER_A, fixtureMp3, "test.mp3"), { status: 429 });
  } finally {
    globalThis.fetch = priorFetch;
    console.error = priorConsoleError;
    if (priorToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = priorToken;
  }
});
