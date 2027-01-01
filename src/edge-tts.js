import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { UserError } from "./errors.js";

const execFileAsync = promisify(execFile);
const EDGE_TTS_BIN =
  process.env.EDGE_TTS_BIN || "/opt/edge-tts/bin/edge-tts";

const ALLOWED_VOICES = new Set([
  "my-MM-NilarNeural",
  "my-MM-ThihaNeural",
]);

export async function synthesizeEdgeTts(text, voiceId) {
  const cleanText = String(text || "").trim();

  if (!cleanText) {
    throw new UserError("စာသားထည့်ပေးပါ။", 400);
  }

  if (cleanText.length > 5000) {
    throw new UserError("စာသားအရှည်ကန့်သတ်ချက် ကျော်နေပါတယ်။", 400);
  }

  if (!ALLOWED_VOICES.has(voiceId)) {
    throw new UserError("ရွေးချယ်ထားသော Edge အသံ မမှန်ပါ။", 400);
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), "voicex-edge-"));
  const output = path.join(dir, "speech.mp3");

  try {
    await execFileAsync(
      EDGE_TTS_BIN,
      [
        "--voice", voiceId,
        "--text", cleanText,
        "--write-media", output,
      ],
      {
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
      }
    );

    const audio = await readFile(output);

    const validMp3 =
      audio.length > 128 &&
      (
        audio.subarray(0, 3).toString("latin1") === "ID3" ||
        (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0)
      );

    if (!validMp3) {
      throw new UserError("Edge TTS အသံဖိုင် မမှန်ပါ။", 502);
    }

    return {
      audio,
      raw: false,
    };
  } catch (err) {
    if (err instanceof UserError) throw err;

    console.error("Edge TTS error:", err.message);

    throw new UserError(
      "Edge TTS ယာယီအသုံးမပြုနိုင်ပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။",
      502
    );
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}