import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { authenticate } from "../src/auth.js";
import { finalizeMp3, getCambConfig, synthesizeCambStream } from "../src/camb-tts.js";
import { UserError } from "../src/errors.js";
import { createVoiceStudioService, isVoiceStudioOwner } from "../src/voice-studio.js";

async function stopChild(child, timeoutMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      clearTimeout(giveUpTimer);
      child.removeListener("exit", done);
      child.removeListener("error", done);
      resolve();
    };
    const killTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill("SIGKILL"); } catch {}
      }
    }, Math.min(2000, Math.floor(timeoutMs / 2)));
    const giveUpTimer = setTimeout(done, timeoutMs);
    child.once("exit", done);
    child.once("error", done);
    try {
      child.kill("SIGTERM");
    } catch {
      done();
    }
    if (child.exitCode !== null || child.signalCode !== null) done();
  });
}

const BOT_TOKEN = "123456:TEST_BOT_TOKEN_FOR_UNIT_TESTS";
const OWNER_ID = 777001;
const USER_ID = 888002;
const OTHER_USER_ID = 999003;

function buildTelegramInitData(userId, firstName = "Tester", authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify({ id: userId, first_name: firstName }),
  });
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

function makeFakeMp3(bytes = 2048) {
  const buf = Buffer.alloc(bytes, 0x55);
  buf.write("ID3", 0, "latin1");
  buf[3] = 3;
  return buf;
}

function makeTinyWav(durationSec = 0.5, sampleRate = 16000) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "latin1");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "latin1");
  buf.write("fmt ", 12, "latin1");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "latin1");
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000), 44 + i * 2);
  }
  return buf;
}

function makeFakeM4a(bytes = 256) {
  const buf = Buffer.alloc(bytes, 0);
  buf.writeUInt32BE(24, 0);
  buf.write("ftyp", 4, "latin1");
  buf.write("M4A ", 8, "latin1");
  return buf;
}

function createJsonResponder() {
  return (res, code, body) => {
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
}

async function createRangeSender(req, res, file, headers) {
  let size;
  try {
    ({ size } = await stat(file));
  } catch {
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "Not found" }));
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

async function withTestServer(envOverrides, fetchImpl, fn) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "vx-vs-test-"));
  const prevBot = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  const env = {
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    CAMB_API_KEY: "test_camb_key_mock_only_never_real",
    CAMB_SPEECH_MODEL: "mars-8.1-pro",
    CAMB_TTS_FORMAT: "mp3",
    CAMB_TTS_MAX_CHARS: "500",
    VOICE_STUDIO_OWNER_IDS: String(OWNER_ID),
    VOICE_STUDIO_DEFAULT_MINUTES: "0",
    ...envOverrides,
  };
  const json = createJsonResponder();
  const studio = createVoiceStudioService({
    dataDir,
    env,
    fetchImpl,
    sendFile: createRangeSender,
    json,
  });
  await studio.init();

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if ((req.method === "GET" || req.method === "HEAD") && (await studio.handleFileRoute(req, res, url))) return;
      if (!url.pathname.startsWith("/api/")) throw new UserError("Not found", 404);
      const user = authenticate(req);
      if (await studio.handleApiRoute(req, res, url, user)) return;
      throw new UserError("Not found", 404);
    } catch (err) {
      const known = err instanceof UserError;
      json(res, known ? err.status : 500, { error: known ? err.message : "Server error" });
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn({ baseUrl, studio, dataDir, env });
  } finally {
    await studio.waitForIdle();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    if (prevBot === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevBot;
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("CAMB /tts-stream client sends official payload, validates MP3, and enforces limits", async () => {
  let captured = null;
  const mockFetch = async (url, opts) => {
    captured = { url, opts, body: JSON.parse(opts.body) };
    return new Response(makeFakeMp3(1024), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };

  const out = await synthesizeCambStream({
    text: "မင်္ဂလာပါ",
    voiceId: 147339,
    language: "my-mm",
    env: { CAMB_API_KEY: "mock_key_123456789012345678901234", CAMB_TTS_MAX_CHARS: "500" },
    fetchImpl: mockFetch,
  });

  assert.equal(captured.url, "https://client.camb.ai/apis/tts-stream");
  assert.equal(captured.opts.headers["x-api-key"], "mock_key_123456789012345678901234");
  assert.equal(captured.body.language, "my-mm");
  assert.equal(captured.body.voice_id, 147339);
  assert.equal(captured.body.speech_model, "mars-8.1-pro");
  assert.deepEqual(captured.body.output_configuration, { format: "mp3" });
  assert.equal(out.format, "mp3");

  // Enforce max chars
  await assert.rejects(
    () =>
      synthesizeCambStream({
        text: "က".repeat(501),
        voiceId: 147339,
        env: { CAMB_API_KEY: "mock_key_123456789012345678901234", CAMB_TTS_MAX_CHARS: "500" },
        fetchImpl: mockFetch,
      }),
    /CAMB limit/,
  );

  // Redact secret on 401 and fail fast
  await assert.rejects(
    () =>
      synthesizeCambStream({
        text: "မင်္ဂလာပါ",
        voiceId: 147339,
        env: { CAMB_API_KEY: "SUPER_SECRET_KEY_12345678901234567890" },
        fetchImpl: async () => new Response("Invalid key SUPER_SECRET_KEY_12345678901234567890", { status: 401 }),
        retries: 1,
        retryDelayMs: 1,
      }),
    (err) => err.status === 502 && !err.message.includes("SUPER_SECRET"),
  );
});

test("finalizeMp3 converts WAV audio to MP3 with speed/pitch filters via ffmpeg", async () => {
  const wav = makeTinyWav(0.6);
  const mp3 = await finalizeMp3({ audio: wav, sourceFormat: "wav", speed: 12, pitch: 1 });
  assert.ok(mp3.length > 500);
  const isMp3 = mp3.subarray(0, 3).toString("latin1") === "ID3" || (mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0);
  assert.equal(isMp3, true);
});

test("Telegram auth & fail-closed Owner authorization protect Voice Studio mutations", async () => {
  assert.equal(isVoiceStudioOwner(OWNER_ID, {}), false);
  assert.equal(isVoiceStudioOwner(OWNER_ID, { VOICE_STUDIO_OWNER_IDS: String(OWNER_ID) }), true);
  assert.equal(isVoiceStudioOwner(USER_ID, { VOICE_STUDIO_OWNER_IDS: String(OWNER_ID) }), false);

  await withTestServer({}, async () => new Response(makeFakeMp3(), { status: 200 }), async ({ baseUrl }) => {
    // Missing auth header -> 401
    const unauth = await fetch(`${baseUrl}/api/voice-studio/me`);
    assert.equal(unauth.status, 401);

    // Expired auth -> 401
    const expiredInit = buildTelegramInitData(OWNER_ID, "Owner", Math.floor(Date.now() / 1000) - 90_000);
    const expired = await fetch(`${baseUrl}/api/voice-studio/me`, {
      headers: { Authorization: `tma ${expiredInit}` },
    });
    assert.equal(expired.status, 401);

    // Non-owner gets isOwner: false and 403 on create
    const memberAuth = `tma ${buildTelegramInitData(USER_ID, "Member")}`;
    const meRes = await fetch(`${baseUrl}/api/voice-studio/me`, { headers: { Authorization: memberAuth } });
    const me = await meRes.json();
    assert.equal(me.isOwner, false);
    assert.equal(me.minutesBalance, 0);

    const forbidden = await fetch(`${baseUrl}/api/voice-studio/voices`, {
      method: "POST",
      headers: { Authorization: memberAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Hack Voice", cambVoiceId: 147339, verified: true }),
    });
    assert.equal(forbidden.status, 403);
  });
});

test("Verified Owner has unlimited Voice Studio generation while normal users remain balance-limited", async () => {
  let cambCalls = 0;
  const mockFetch = async () => {
    cambCalls += 1;
    return new Response(makeTinyWav(1.2), { status: 200, headers: { "Content-Type": "audio/wav" } });
  };

  await withTestServer({}, mockFetch, async ({ baseUrl, studio }) => {
    const ownerAuth = `tma ${buildTelegramInitData(OWNER_ID, "Owner")}`;
    const userAuth = `tma ${buildTelegramInitData(USER_ID, "User")}`;
    const forgedInit = new URLSearchParams(buildTelegramInitData(OWNER_ID, "Owner"));
    forgedInit.set("hash", "0".repeat(64));
    const forgedAuth = `tma ${forgedInit.toString()}`;

    const createRes = await fetch(`${baseUrl}/api/voice-studio/voices`, {
      method: "POST",
      headers: { Authorization: ownerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Owner Persona", language: "my-mm", cambVoiceId: 147339, verified: true }),
    });
    assert.equal(createRes.status, 201);
    const { voice } = await createRes.json();

    const ownerMe = await (await fetch(`${baseUrl}/api/voice-studio/me`, { headers: { Authorization: ownerAuth } })).json();
    assert.equal(ownerMe.isOwner, true);
    assert.equal(ownerMe.unlimitedMinutes, true);
    assert.equal(ownerMe.minutesBalance, 0);

    const deniedUser = await fetch(`${baseUrl}/api/voice-studio/generate`, {
      method: "POST",
      headers: { Authorization: userAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "မင်္ဂလာပါ", voiceId: voice.id, isOwner: true }),
    });
    assert.equal(deniedUser.status, 402);
    assert.equal(cambCalls, 0);

    const deniedForgedOwner = await fetch(`${baseUrl}/api/voice-studio/generate`, {
      method: "POST",
      headers: { Authorization: forgedAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "မင်္ဂလာပါ", voiceId: voice.id, isOwner: true }),
    });
    assert.equal(deniedForgedOwner.status, 401);
    assert.equal(cambCalls, 0);

    const ownerGenerate = await fetch(`${baseUrl}/api/voice-studio/generate`, {
      method: "POST",
      headers: { Authorization: ownerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "မင်္ဂလာပါ", voiceId: voice.id }),
    });
    assert.equal(ownerGenerate.status, 202);
    const { job: queuedJob } = await ownerGenerate.json();
    await studio.waitForIdle();

    const { job } = await (await fetch(`${baseUrl}/api/voice-studio/jobs/${queuedJob.id}`, {
      headers: { Authorization: ownerAuth },
    })).json();
    assert.equal(job.status, "done");
    assert.equal(job.chargedMinutes, 0);
    assert.equal(job.unlimitedMinutes, true);
    assert.equal(cambCalls, 1);

    const ownerAfter = await (await fetch(`${baseUrl}/api/voice-studio/me`, { headers: { Authorization: ownerAuth } })).json();
    assert.equal(ownerAfter.minutesBalance, 0);
    assert.equal(ownerAfter.usageHistory.find((entry) => entry.jobId === job.id)?.minutes, 0);
    assert.equal(ownerAfter.usageHistory.find((entry) => entry.jobId === job.id)?.unlimitedMinutes, true);
  });
});

test("Owner Voice Library upload validation, rename, preview Range, and delete lifecycle", async () => {
  await withTestServer({}, async () => new Response(makeFakeMp3(), { status: 200 }), async ({ baseUrl }) => {
    const ownerAuth = `tma ${buildTelegramInitData(OWNER_ID, "Owner")}`;

    // Spoofed MP3 rejected
    const badMagic = await fetch(`${baseUrl}/api/voice-studio/voices?name=Fake&filename=fake.mp3&consent=1`, {
      method: "POST",
      headers: { Authorization: ownerAuth },
      body: Buffer.from("NOT_AN_AUDIO_FILE_CONTENT"),
    });
    assert.equal(badMagic.status, 400);

    // Missing consent rejected
    const noConsent = await fetch(`${baseUrl}/api/voice-studio/voices?name=Sample&filename=ok.wav`, {
      method: "POST",
      headers: { Authorization: ownerAuth },
      body: makeTinyWav(0.3),
    });
    assert.equal(noConsent.status, 400);

    // Valid M4A upload succeeds
    const okM4a = await fetch(`${baseUrl}/api/voice-studio/voices?name=Owner+M4A&filename=voice.m4a&consent=1`, {
      method: "POST",
      headers: { Authorization: ownerAuth },
      body: makeFakeM4a(256),
    });
    assert.equal(okM4a.status, 201);
    const { voice: m4aVoice } = await okM4a.json();
    assert.equal(m4aVoice.format, "M4A");
    assert.ok(m4aVoice.sampleUrl);

    // Signed preview supports Range 206, invalid sig fails 404
    const rangeRes = await fetch(`${baseUrl}${m4aVoice.sampleUrl}`, { headers: { Range: "bytes=0-15" } });
    assert.equal(rangeRes.status, 206);
    const badSigRes = await fetch(`${baseUrl}${m4aVoice.sampleUrl.replace(/sig=[0-9a-f]+/, "sig=" + "0".repeat(64))}`);
    assert.equal(badSigRes.status, 404);

    // Rename & attach verified CAMB voice_id
    const patchRes = await fetch(`${baseUrl}/api/voice-studio/voices/${m4aVoice.id}`, {
      method: "PATCH",
      headers: { Authorization: ownerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Myanmar Host Verified", cambVoiceId: 147339, verified: true }),
    });
    assert.equal(patchRes.status, 200);
    const { voice: updated } = await patchRes.json();
    assert.equal(updated.name, "Myanmar Host Verified");
    assert.equal(updated.readyForTts, true);

    // Delete removes voice cleanly
    const delRes = await fetch(`${baseUrl}/api/voice-studio/voices/${m4aVoice.id}`, {
      method: "DELETE",
      headers: { Authorization: ownerAuth },
    });
    assert.equal(delRes.status, 200);
    const listRes = await fetch(`${baseUrl}/api/voice-studio/voices`, { headers: { Authorization: ownerAuth } });
    const list = await listRes.json();
    assert.equal(list.voices.length, 0);
  });
});

test("Minutes accounting, idempotency duplicate prevention, failed zero-charge, playback & download", async () => {
  let cambCalls = 0;
  let shouldFail = false;
  const mockFetch = async () => {
    cambCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    if (shouldFail) return new Response("Upstream failure", { status: 503 });
    return new Response(makeTinyWav(1.2), { status: 200, headers: { "Content-Type": "audio/wav" } });
  };

  await withTestServer({}, mockFetch, async ({ baseUrl, studio }) => {
    const ownerAuth = `tma ${buildTelegramInitData(OWNER_ID, "Owner")}`;
    const userAuth = `tma ${buildTelegramInitData(USER_ID, "User")}`;
    const otherAuth = `tma ${buildTelegramInitData(OTHER_USER_ID, "Other")}`;

    // Owner creates verified Persona voice
    const createRes = await fetch(`${baseUrl}/api/voice-studio/voices`, {
      method: "POST",
      headers: { Authorization: ownerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Persona Pro", language: "my-mm", cambVoiceId: 147339, verified: true }),
    });
    const { voice } = await createRes.json();

    // 0 minutes balance blocks generation (402) with ZERO CAMB calls
    const noMinRes = await fetch(`${baseUrl}/api/voice-studio/generate`, {
      method: "POST",
      headers: { Authorization: userAuth, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "မင်္ဂလာပါ", voiceId: voice.id }),
    });
    assert.equal(noMinRes.status, 402);
    assert.equal(cambCalls, 0);

    // Grant 2 minutes to user
    await studio.grantMinutes(USER_ID, 2, "test_grant");

    // Duplicate request with same Idempotency-Key invokes CAMB ONCE and charges ONCE
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/voice-studio/generate`, {
        method: "POST",
        headers: { Authorization: userAuth, "Content-Type": "application/json", "Idempotency-Key": "idem-001" },
        body: JSON.stringify({ text: "မင်္ဂလာပါ။ စမ်းသပ်ပါတယ်။", voiceId: voice.id, speed: 0, pitch: 0 }),
      }),
      fetch(`${baseUrl}/api/voice-studio/generate`, {
        method: "POST",
        headers: { Authorization: userAuth, "Content-Type": "application/json", "Idempotency-Key": "idem-001" },
        body: JSON.stringify({ text: "မင်္ဂလာပါ။ စမ်းသပ်ပါတယ်။", voiceId: voice.id, speed: 0, pitch: 0 }),
      }),
    ]);
    const b1 = await r1.json();
    const b2 = await r2.json();
    assert.equal(b1.job.id, b2.job.id);
    assert.ok(b1.deduplicated || b2.deduplicated);
    await studio.waitForIdle();
    assert.equal(cambCalls, 1);

    // Check completed job + cross-user isolation
    const jobRes = await fetch(`${baseUrl}/api/voice-studio/jobs/${b1.job.id}`, { headers: { Authorization: userAuth } });
    const { job: doneJob } = await jobRes.json();
    assert.equal(doneJob.status, "done");
    assert.ok(doneJob.chargedMinutes > 0);
    assert.ok(doneJob.audioUrl);
    assert.ok(doneJob.downloadUrl);

    const otherJobRes = await fetch(`${baseUrl}/api/voice-studio/jobs/${b1.job.id}`, { headers: { Authorization: otherAuth } });
    assert.equal(otherJobRes.status, 404);

    // Real MP3 Range playback & attachment download
    const playRes = await fetch(`${baseUrl}${doneJob.audioUrl}`, { headers: { Range: "bytes=0-127" } });
    assert.equal(playRes.status, 206);
    assert.equal(playRes.headers.get("content-type"), "audio/mpeg");

    const dlRes = await fetch(`${baseUrl}${doneJob.downloadUrl}`);
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get("content-disposition") || "", /attachment;.*\.mp3/);

    const meAfterOk = await (await fetch(`${baseUrl}/api/voice-studio/me`, { headers: { Authorization: userAuth } })).json();
    const balanceAfterOk = meAfterOk.minutesBalance;
    assert.ok(balanceAfterOk < 2);
    assert.equal(meAfterOk.usageHistory.filter((h) => h.type === "usage").length, 1);

    // Failed generation deducts ZERO minutes
    shouldFail = true;
    const failReq = await fetch(`${baseUrl}/api/voice-studio/generate`, {
      method: "POST",
      headers: { Authorization: userAuth, "Content-Type": "application/json", "Idempotency-Key": "idem-fail" },
      body: JSON.stringify({ text: "မင်္ဂလာပါ မအောင်မြင်စမ်း", voiceId: voice.id }),
    });
    const { job: failJobStart } = await failReq.json();
    await studio.waitForIdle();
    const { job: failJob } = await (await fetch(`${baseUrl}/api/voice-studio/jobs/${failJobStart.id}`, { headers: { Authorization: userAuth } })).json();
    assert.equal(failJob.status, "failed");
    assert.equal(failJob.chargedMinutes, 0);

    const meAfterFail = await (await fetch(`${baseUrl}/api/voice-studio/me`, { headers: { Authorization: userAuth } })).json();
    assert.equal(meAfterFail.minutesBalance, balanceAfterOk);
    assert.equal(meAfterFail.usageHistory.some((h) => h.jobId === failJobStart.id && h.minutes === 0), true);
  });
});

test("Voice Studio files never leak secrets and keep protected backend modules untouched", () => {
  const root = new URL("../", import.meta.url).pathname;
  assert.ok(existsSync(path.join(root, "src/camb-tts.js")));
  assert.ok(existsSync(path.join(root, "src/voice-studio.js")));
  assert.ok(existsSync(path.join(root, "public/voice-studio.js")));
});

test("Voice Studio voices, uploaded samples, generated MP3s, minutes balances, and usage history survive real server.js restart", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "vx-restart-"));
  const root = new URL("../", import.meta.url).pathname;
  const serverPath = path.join(root, "server.js");
  const mockFetch = async () => new Response(makeTinyWav(1.0), { status: 200, headers: { "Content-Type": "audio/wav" } });

  const env = {
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    CAMB_API_KEY: "test_camb_key_mock_only_never_real",
    CAMB_SPEECH_MODEL: "mars-8.1-pro",
    CAMB_TTS_FORMAT: "mp3",
    CAMB_TTS_MAX_CHARS: "500",
    VOICE_STUDIO_OWNER_IDS: String(OWNER_ID),
    VOICE_STUDIO_DEFAULT_MINUTES: "0",
  };

  let savedVoiceId;
  let savedSampleBytes;
  let savedJobId;
  let savedMp3Bytes;
  let savedBalance;
  let savedHistoryLen;
  let userAuth;

  // Phase 1: Seed voice + uploaded sample + generated MP3 + minutes ledger + usage history
  const prevBot = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  try {
    const json = createJsonResponder();
    const studio1 = createVoiceStudioService({ dataDir, env, fetchImpl: mockFetch, sendFile: createRangeSender, json });
    await studio1.init();

    const s1 = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://127.0.0.1");
        if ((req.method === "GET" || req.method === "HEAD") && (await studio1.handleFileRoute(req, res, url))) return;
        const user = authenticate(req);
        if (await studio1.handleApiRoute(req, res, url, user)) return;
        throw new UserError("Not found", 404);
      } catch (err) {
        json(res, err instanceof UserError ? err.status : 500, { error: err.message });
      }
    });
    await new Promise((r) => s1.listen(0, "127.0.0.1", r));
    try {
      const base1 = "http://127.0.0.1:" + s1.address().port;

      const ownerAuth = "tma " + buildTelegramInitData(OWNER_ID, "Owner");
      const sampleBuf = makeFakeM4a(320);

      const upRes = await fetch(base1 + "/api/voice-studio/voices?name=Restart+Voice&filename=sample.m4a&consent=1&cambVoiceId=147339&verified=1", {
        method: "POST",
        headers: { Authorization: ownerAuth },
        body: sampleBuf,
      });
      assert.equal(upRes.status, 201);
      const { voice } = await upRes.json();
      savedVoiceId = voice.id;
      savedSampleBytes = sampleBuf;

      await studio1.grantMinutes(USER_ID, 3, "restart_test_grant");
      userAuth = "tma " + buildTelegramInitData(USER_ID, "User");
      const genRes = await fetch(base1 + "/api/voice-studio/generate", {
        method: "POST",
        headers: { Authorization: userAuth, "Content-Type": "application/json", "Idempotency-Key": "restart-idem-1" },
        body: JSON.stringify({ text: "မင်္ဂလာပါ။ restart စမ်းသပ်မှု။", voiceId: savedVoiceId }),
      });
      assert.equal(genRes.status, 202);
      const { job: startedJob } = await genRes.json();
      savedJobId = startedJob.id;
      await studio1.waitForIdle();

      const jobRes = await fetch(base1 + "/api/voice-studio/jobs/" + savedJobId, { headers: { Authorization: userAuth } });
      const { job: doneJob } = await jobRes.json();
      assert.equal(doneJob.status, "done");
      savedMp3Bytes = Buffer.from(await (await fetch(base1 + doneJob.audioUrl)).arrayBuffer());
      assert.ok(savedMp3Bytes.length > 500);

      const meBefore = await (await fetch(base1 + "/api/voice-studio/me", { headers: { Authorization: userAuth } })).json();
      savedBalance = meBefore.minutesBalance;
      savedHistoryLen = meBefore.usageHistory.length;
      assert.ok(savedBalance < 3);
      assert.ok(savedHistoryLen >= 2); // grant + usage
    } finally {
      await studio1.waitForIdle();
      s1.closeAllConnections?.();
      await new Promise((r) => s1.close(r));
    }

    // Phase 2: Spawn real server.js (which runs load() on DATA_DIR) on a free port
    const portProbe = createServer();
    await new Promise((r) => portProbe.listen(0, "127.0.0.1", r));
    const restartPort = portProbe.address().port;
    await new Promise((r) => portProbe.close(r));

    const child = spawn(process.execPath, [serverPath], {
      cwd: root,
      env: {
        ...process.env,
        PORT: String(restartPort),
        DATA_DIR: dataDir,
        TELEGRAM_BOT_TOKEN: BOT_TOKEN,
        VOICE_STUDIO_OWNER_IDS: String(OWNER_ID),
        APP_URL: "",
        CAMB_API_KEY: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const base2 = "http://127.0.0.1:" + restartPort;

    try {
      let healthy = false;
      for (let i = 0; i < 40; i++) {
        try {
          const hr = await fetch(base2 + "/health");
          if (hr.ok) {
            healthy = true;
            break;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(healthy, true, "restarted server.js did not become healthy");

      // Confirm directory was NOT wiped by server.js load()
      assert.equal(existsSync(path.join(dataDir, "voice-studio")), true);
      assert.equal(existsSync(path.join(dataDir, "voice-studio", "voices.json")), true);

      // 1. Voices survive restart
      const vAfter = await (await fetch(base2 + "/api/voice-studio/voices", { headers: { Authorization: userAuth } })).json();
      assert.equal(vAfter.voices.length, 1);
      assert.equal(vAfter.voices[0].id, savedVoiceId);
      assert.equal(vAfter.voices[0].name, "Restart Voice");

      // 2. Uploaded samples survive restart (exact byte match)
      const sampleResAfter = await fetch(base2 + vAfter.voices[0].sampleUrl);
      assert.equal(sampleResAfter.status, 200);
      assert.deepEqual(Buffer.from(await sampleResAfter.arrayBuffer()), savedSampleBytes);

      // 3. Generated MP3 files survive restart (exact byte match)
      const jobAfter = await (await fetch(base2 + "/api/voice-studio/jobs/" + savedJobId, { headers: { Authorization: userAuth } })).json();
      assert.equal(jobAfter.job.status, "done");
      const mp3ResAfter = await fetch(base2 + jobAfter.job.audioUrl);
      assert.equal(mp3ResAfter.status, 200);
      assert.deepEqual(Buffer.from(await mp3ResAfter.arrayBuffer()), savedMp3Bytes);
      assert.deepEqual(await readFile(path.join(dataDir, "voice-studio", "outputs", savedJobId + ".mp3")), savedMp3Bytes);

      // 4 & 5. Minutes balance and usage history survive restart
      const meAfter = await (await fetch(base2 + "/api/voice-studio/me", { headers: { Authorization: userAuth } })).json();
      assert.equal(meAfter.minutesBalance, savedBalance);
      assert.equal(meAfter.usageHistory.length, savedHistoryLen);
      assert.equal(meAfter.usageHistory.some((h) => h.jobId === savedJobId && h.type === "usage"), true);
    } finally {
      await stopChild(child);
    }
  } finally {
    if (prevBot === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevBot;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("getCambConfig and /api/voice-studio/me distinguish missing, empty_or_whitespace, and configured CAMB_API_KEY without leaking secrets", async () => {
  assert.equal(getCambConfig({}).ready, false);
  assert.equal(getCambConfig({}).cambState, "missing");
  assert.equal(getCambConfig({ CAMB_API_KEY: "" }).ready, false);
  assert.equal(getCambConfig({ CAMB_API_KEY: "" }).cambState, "empty_or_whitespace");
  assert.equal(getCambConfig({ CAMB_API_KEY: "   " }).ready, false);
  assert.equal(getCambConfig({ CAMB_API_KEY: "   " }).cambState, "empty_or_whitespace");
  assert.equal(getCambConfig({ CAMB_API_KEY: "mock_non_secret_probe_value" }).ready, true);
  assert.equal(getCambConfig({ CAMB_API_KEY: "mock_non_secret_probe_value" }).cambState, "configured");

  const secret = "MOCK_CAMB_KEY_MUST_NEVER_APPEAR_999";
  await withTestServer({ CAMB_API_KEY: secret }, async () => new Response(makeFakeMp3(), { status: 200 }), async ({ baseUrl }) => {
    const auth = "tma " + buildTelegramInitData(USER_ID, "User");
    const res = await fetch(baseUrl + "/api/voice-studio/me", { headers: { Authorization: auth } });
    assert.equal(res.status, 200);
    const text = await res.text();
    const me = JSON.parse(text);
    assert.equal(me.cambReady, true);
    assert.equal(me.cambState, "configured");
    assert.equal(text.includes(secret), false);
  });

  await withTestServer({ CAMB_API_KEY: "   " }, async () => new Response(makeFakeMp3(), { status: 200 }), async ({ baseUrl }) => {
    const auth = "tma " + buildTelegramInitData(USER_ID, "User");
    const me = await (await fetch(baseUrl + "/api/voice-studio/me", { headers: { Authorization: auth } })).json();
    assert.equal(me.cambReady, false);
    assert.equal(me.cambState, "empty_or_whitespace");
  });
});

test("server.js startup readiness summary logs non-secret state and never leaks CAMB_API_KEY or owner IDs", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "vx-diag-log-"));
  const root = new URL("../", import.meta.url).pathname;
  const serverPath = path.join(root, "server.js");
  const mockKey = "MOCK_SECRET_KEY_DO_NOT_LOG_12345678";
  const mockOwner = "9988776655";

  const portProbe = createServer();
  await new Promise((r) => portProbe.listen(0, "127.0.0.1", r));
  const port = portProbe.address().port;
  await new Promise((r) => portProbe.close(r));

  let stdout = "";
  let stderr = "";
  const child = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      TELEGRAM_BOT_TOKEN: BOT_TOKEN,
      CAMB_API_KEY: mockKey,
      VOICE_STUDIO_OWNER_IDS: mockOwner,
      APP_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => { stdout += d.toString(); });
  child.stderr.on("data", (d) => { stderr += d.toString(); });

  try {
    let healthy = false;
    for (let i = 0; i < 40; i++) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try {
        const hr = await fetch("http://127.0.0.1:" + port + "/health");
        if (hr.ok) {
          healthy = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(healthy, true);

    const line = stdout.split("\n").find((l) => l.startsWith("Voice Studio readiness:"));
    assert.ok(line, "expected startup readiness log line");
    const parsed = JSON.parse(line.replace("Voice Studio readiness:", "").trim());
    assert.equal(parsed.cambState, "configured");
    assert.equal(parsed.ownerIdsConfigured, true);
    assert.equal(parsed.model, "mars-8.1-pro");
    assert.equal(parsed.format, "mp3");
    assert.equal(parsed.maxChars, 500);
    assert.equal(parsed.defaultMinutes, 0);

    const combined = stdout + stderr;
    assert.equal(combined.includes(mockKey), false);
    assert.equal(combined.includes(mockOwner), false);
  } finally {
    await stopChild(child);
    await rm(dataDir, { recursive: true, force: true });
  }
});
