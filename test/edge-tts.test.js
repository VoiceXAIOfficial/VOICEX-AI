import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { authenticate } from "../src/auth.js";
import { createEdgeTtsGenerator } from "../src/edge-tts.js";
import { UserError } from "../src/errors.js";
import { createEdgeTtsService } from "../src/tts.js";

const execFileAsync = promisify(execFile);
const BOT_TOKEN = "123456:TEST_BOT_TOKEN_FOR_UNIT_TESTS";
const USER_ID = 832001;
const OTHER_USER_ID = 832002;
const validRequest = {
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
  const check = [...params].map(([key, value]) => `${key}=${value}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  params.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return params.toString();
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function withApi({ generate = async () => fixture, maxPerDay = 10, maxConcurrent = 2 } = {}, run) {
  const priorToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  const tts = createEdgeTtsService({ generate, json, maxPerDay, maxConcurrent });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (!url.pathname.startsWith("/api/")) throw new UserError("Not found", 404);
      const user = authenticate(req);
      if (await tts.handleApiRoute(req, res, url, user)) return;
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
    await tts.dispose();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    if (priorToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = priorToken;
  }
}

async function request(baseUrl, body = validRequest, userId = USER_ID, method = "POST") {
  return fetch(`${baseUrl}/api/tts/generate`, {
    method,
    headers: {
      Authorization: `tma ${initData(userId)}`,
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
}

async function tempTtsDirs() {
  return (await readdir(os.tmpdir())).filter((name) => name.startsWith("voicex-edge-")).sort();
}

before(async () => {
  fixtureDir = await mkdtemp(path.join(os.tmpdir(), "voicex-edge-test-"));
  fixtureMp3 = path.join(fixtureDir, "fixture.mp3");
  await execFileAsync("ffmpeg", [
    "-v", "error",
    "-f", "lavfi",
    "-i", "sine=frequency=440:duration=0.25",
    "-codec:a", "libmp3lame",
    "-q:a", "9",
    fixtureMp3,
  ]);
  fixture = await readFile(fixtureMp3);
});

after(async () => {
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
});

test("Edge generator passes both Myanmar voices and signed adjustments safely and validates MP3", async () => {
  const beforeDirs = await tempTtsDirs();
  const calls = [];
  const generate = createEdgeTtsGenerator({
    edgeTtsBin: "/mock/edge-tts",
    run: async (command, args, options) => {
      if (command === "/mock/edge-tts") {
        calls.push(args);
        assert.equal(options.timeout, 90_000);
        await writeFile(args[args.indexOf("--write-media") + 1], fixture);
        return {};
      }
      return execFileAsync(command, args, options);
    },
  });

  const cases = [
    { voice: "my-MM-ThihaNeural", speed: 10, pitch: 3, rate: "--rate=+10%", pitchArg: "--pitch=+3Hz" },
    { voice: "my-MM-NilarNeural", speed: -15, pitch: -4, rate: "--rate=-15%", pitchArg: "--pitch=-4Hz" },
  ];
  for (const { voice, speed, pitch, rate, pitchArg } of cases) {
    const audio = await generate("မင်္ဂလာပါ VoiceX AI", voice, speed, pitch);
    assert.deepEqual(audio, fixture);
    assert.deepEqual(calls.at(-1).slice(0, 6), [
      "--voice", voice,
      "--text", "မင်္ဂလာပါ VoiceX AI",
      rate,
      pitchArg,
    ]);
  }
  assert.deepEqual(await tempTtsDirs(), beforeDirs);
});

test("Edge generator maps timeout and invalid output errors and removes temporary files", async () => {
  const beforeDirs = await tempTtsDirs();
  const timedOut = createEdgeTtsGenerator({
    edgeTtsBin: "/mock/edge-tts",
    run: async () => {
      const error = new Error("timed out");
      error.code = "ETIMEDOUT";
      error.killed = true;
      throw error;
    },
  });
  await assert.rejects(timedOut(validRequest.text, validRequest.voice, 0, 0), { status: 504 });
  assert.deepEqual(await tempTtsDirs(), beforeDirs);

  const invalidAudio = createEdgeTtsGenerator({
    edgeTtsBin: "/mock/edge-tts",
    run: async (command, args, options) => {
      if (command === "/mock/edge-tts") {
        await writeFile(args[args.indexOf("--write-media") + 1], Buffer.alloc(512, 0x55));
        return {};
      }
      return execFileAsync(command, args, options);
    },
  });
  await assert.rejects(invalidAudio(validRequest.text, validRequest.voice, 0, 0), { status: 502 });
  assert.deepEqual(await tempTtsDirs(), beforeDirs);

  const invalidMp3 = createEdgeTtsGenerator({
    edgeTtsBin: "/mock/edge-tts",
    run: async (command, args, options) => {
      if (command === "/mock/edge-tts") {
        await writeFile(args[args.indexOf("--write-media") + 1], Buffer.concat([Buffer.from("ID3"), Buffer.alloc(509)]));
        return {};
      }
      return execFileAsync(command, args, options);
    },
  });
  await assert.rejects(invalidMp3(validRequest.text, validRequest.voice, 0, 0), { status: 502 });
  assert.deepEqual(await tempTtsDirs(), beforeDirs);

  const missingOutput = createEdgeTtsGenerator({
    edgeTtsBin: "/mock/edge-tts",
    run: async () => ({}),
  });
  await assert.rejects(missingOutput(validRequest.text, validRequest.voice, 0, 0), { status: 502 });
  assert.deepEqual(await tempTtsDirs(), beforeDirs);

  const failed = createEdgeTtsGenerator({
    edgeTtsBin: "/mock/edge-tts",
    run: async () => {
      const error = new Error("subprocess failed");
      error.code = 2;
      error.stderr = [
        "edge-tts: error: argument --rate: expected one argument",
        validRequest.text,
        "Authorization: tma private-init-data",
        "Bearer private-api-key",
        "bot_token=123456:TEST_BOT_TOKEN_FOR_UNIT_TESTS",
      ].join("\n");
      throw error;
    },
  });
  const priorToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_BOT_TOKEN_FOR_UNIT_TESTS";
  const logs = [];
  const priorConsoleError = console.error;
  console.error = (...args) => logs.push(args.join(" "));
  try {
    await assert.rejects(failed(validRequest.text, validRequest.voice, -15, 0), { status: 502 });
  } finally {
    console.error = priorConsoleError;
    if (priorToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = priorToken;
  }
  const diagnostic = logs.join("\n");
  assert.match(diagnostic, /argument --rate: expected one argument/);
  for (const secret of [validRequest.text, "private-init-data", "private-api-key", "TEST_BOT_TOKEN_FOR_UNIT_TESTS"]) {
    assert.equal(diagnostic.includes(secret), false);
  }
  assert.deepEqual(await tempTtsDirs(), beforeDirs);
});

test("Edge request validation enforces text, voice, speed, pitch, and Unicode code-point limits", async () => {
  const invalidRequests = [
    { ...validRequest, text: "" },
    { ...validRequest, text: " \n\t " },
    { ...validRequest, text: "မ".repeat(5001) },
    { ...validRequest, voice: "en-US-AriaNeural" },
    { ...validRequest, speed: -55 },
    { ...validRequest, speed: 11 },
    { ...validRequest, pitch: 21 },
    { ...validRequest, pitch: 1.5 },
  ];
  let generated = 0;
  await withApi({ generate: async () => { generated++; return fixture; } }, async (baseUrl) => {
    for (const input of invalidRequests) {
      const response = await request(baseUrl, input);
      assert.equal(response.status, 400, JSON.stringify(input));
    }
    const accepted = await request(baseUrl, { ...validRequest, text: "😀".repeat(5000) });
    assert.equal(accepted.status, 200);
    assert.equal(generated, 1);
  });
});

test("TTS API requires Telegram initData authentication and returns only authenticated MP3 responses", async () => {
  let calls = 0;
  await withApi({ generate: async () => { calls++; return fixture; } }, async (baseUrl) => {
    const unauthenticated = await fetch(`${baseUrl}/api/tts/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validRequest),
    });
    assert.equal(unauthenticated.status, 401);

    const badAuth = await fetch(`${baseUrl}/api/tts/generate`, {
      method: "POST",
      headers: { Authorization: "tma forged", "Content-Type": "application/json" },
      body: JSON.stringify(validRequest),
    });
    assert.equal(badAuth.status, 401);

    const response = await request(baseUrl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture);
    assert.equal(calls, 1);

    const otherUserRead = await request(baseUrl, undefined, OTHER_USER_ID, "GET");
    assert.equal(otherUserRead.status, 405);
    assert.equal(calls, 1);
  });
});

test("TTS API enforces per-user request limits, global concurrency, body size, and method", async () => {
  await withApi({ maxPerDay: 1 }, async (baseUrl) => {
    assert.equal((await request(baseUrl)).status, 200);
    const limited = await request(baseUrl);
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).error, /Daily TTS limit/);
  });

  let release;
  let entered;
  const running = new Promise((resolve) => { entered = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  await withApi({
    maxConcurrent: 1,
    generate: async () => {
      entered();
      await gate;
      return fixture;
    },
  }, async (baseUrl) => {
    const first = request(baseUrl);
    await running;
    const second = await request(baseUrl, validRequest, OTHER_USER_ID);
    assert.equal(second.status, 429);
    release();
    assert.equal((await first).status, 200);
  });

  await withApi({}, async (baseUrl) => {
    const tooLarge = await fetch(`${baseUrl}/api/tts/generate`, {
      method: "POST",
      headers: {
        Authorization: `tma ${initData(USER_ID)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...validRequest, text: "x".repeat(25_000) }),
    });
    assert.equal(tooLarge.status, 413);
    const method = await request(baseUrl, undefined, USER_ID, "GET");
    assert.equal(method.status, 405);
  });
});

test("TTS generation failures return errors rather than audio success", async () => {
  await withApi({
    generate: async () => { throw new UserError("Edge TTS timed out. Please try again.", 504); },
  }, async (baseUrl) => {
    const response = await request(baseUrl);
    assert.equal(response.status, 504);
    assert.match((await response.json()).error, /timed out/);
  });
});
