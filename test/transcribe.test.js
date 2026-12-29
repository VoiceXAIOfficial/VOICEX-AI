import test from "node:test";
import assert from "node:assert/strict";
import { transcriptionOptions } from "../src/transcribe.js";

test("automatic language selection enables detection", () => {
  assert.deepEqual(transcriptionOptions("auto"), {
    language_detection: true,
    speech_models: ["assemblyai-stt-3-7", "universal-2"],
  });
});

test("a selected language is sent as the transcription language", () => {
  for (const language_code of ["zh", "th", "en", "ko", "ja"]) {
    assert.deepEqual(transcriptionOptions(language_code), {
      language_code,
      language_detection: false,
      speech_models: ["assemblyai-stt-3-7", "universal-2"],
    });
  }
});

test("unsupported language values fall back to automatic detection", () => {
  assert.equal(transcriptionOptions("other").language_detection, true);
});
