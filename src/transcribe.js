// Speech to timed words with AssemblyAI.
import { readFile } from "node:fs/promises";
import { UserError } from "./errors.js";
import { key, request } from "./http.js";

const API = "https://api.assemblyai.com/v2";
export const LANGUAGES = new Set(["auto", "zh", "th", "en", "ko", "ja"]);

export function transcriptionOptions(language) {
  const selected = LANGUAGES.has(language) ? language : "auto";
  return {
    ...(selected === "auto" ? { language_detection: true } : { language_code: selected, language_detection: false }),
    speech_models: ["assemblyai-stt-3-7", "universal-2"],
  };
}

export async function transcribe(audioFile, language = "auto") {
  const authorization = key("ASSEMBLYAI_API_KEY");
  const { upload_url } = await request("AssemblyAI", `${API}/upload`, {
    method: "POST",
    headers: { authorization, "content-type": "application/octet-stream" },
    body: await readFile(audioFile),
    seconds: 180,
  });
  let job = await request("AssemblyAI", `${API}/transcript`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify({ audio_url: upload_url, ...transcriptionOptions(language) }),
  });
  const deadline = Date.now() + 8 * 60_000;
  while (job.status !== "completed") {
    if (job.status === "error") {
      console.error("AssemblyAI", job.error);
      throw new UserError(/no spoken audio|language_detection/i.test(job.error) ? "I could not hear any speech in that video." : "AssemblyAI could not transcribe that video.");
    }
    if (Date.now() > deadline) throw new UserError("Transcription took too long. Try again.");
    await new Promise((r) => setTimeout(r, 3000));
    job = await request("AssemblyAI", `${API}/transcript/${job.id}`, { headers: { authorization }, seconds: 30 });
  }
  return (job.words || []).map((w) => ({ text: w.text, start: w.start / 1000, end: w.end / 1000 }));
}
