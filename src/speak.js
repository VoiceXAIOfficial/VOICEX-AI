// Burmese text to speech with CAMB.AI: https://docs.camb.ai/api-reference/endpoint/create-tts-stream
import { UserError } from "./errors.js";
import { key, request } from "./http.js";

// Public CAMB.AI voices. CAMB_VOICE_FEMALE_ID and CAMB_VOICE_MALE_ID pick others.
export const VOICES = {
  female: Number(process.env.CAMB_VOICE_FEMALE_ID || 147339),
  male: Number(process.env.CAMB_VOICE_MALE_ID || 170626),
};
const MODEL = process.env.CAMB_SPEECH_MODEL || "mars-8.1-pro";
/** Longest text one request may carry on CAMB.AI's free plan. */
export const MAX_CHARS = 500;

/** Returns { audio: Buffer, raw: false }; the audio is a WAV file. */
export async function synthesize(text, voice) {
  const audio = await request("CAMB.AI", "https://client.camb.ai/apis/tts-stream", {
    method: "POST",
    headers: { "x-api-key": key("CAMB_API_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify({
      text: text.padEnd(3, "။"), // the API needs at least 3 characters
      language: "my-mm",
      voice_id: VOICES[voice],
      speech_model: MODEL,
      output_configuration: { format: "wav" },
    }),
    binary: true,
    seconds: 120,
  });
  if (audio.length <= 44 || audio.toString("latin1", 0, 4) !== "RIFF") {
    throw new UserError("CAMB.AI returned no audio. Try again.", 502);
  }
  return { audio, raw: false };
}
