// Burmese text to speech with Gemini.
import { UserError } from "./errors.js";
import { key, request } from "./http.js";

export const VOICES = { female: "Kore", male: "Charon" };
// Each model has its own quota, so later ones also cover an exhausted earlier one.
const MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"];
const benched = new Map(); // model -> time it may be tried first again

/** Returns { audio: Buffer, raw: boolean } where raw means headerless 24 kHz PCM rather than WAV. */
export async function synthesize(text, voice) {
  const now = Date.now();
  const order = [...MODELS].sort((a, b) => (benched.get(a) > now) - (benched.get(b) > now));
  let failure;
  for (const model of order) {
    try {
      const res = await request("Gemini", `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key("GEMINI_API_KEY"), "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[voice] } } } },
        }),
        retries: 1,
        seconds: 90,
      });
      const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
      if (part) return { audio: Buffer.from(part.data, "base64"), raw: !/wav/i.test(part.mimeType) };
      failure = new UserError("Gemini returned no audio. Try again.", 502);
    } catch (err) {
      if (![0, 404, 429, 500, 502, 503, 504].includes(err.upstream)) throw err;
      benched.set(model, Date.now() + 10 * 60_000);
      failure = err;
    }
  }
  throw failure;
}
