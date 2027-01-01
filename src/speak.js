// VOICEX-AI Multi-provider TTS
// Gemini TTS + Microsoft Edge TTS

import { UserError } from "./errors.js";
import { key, request } from "./http.js";
import { synthesizeEdgeTts } from "./edge-tts.js";

// Keys are used by the existing video upload pipeline.
// Do not rename female/male: existing jobs depend on them.
export const VOICES = {
  female: {
    provider: "gemini",
    voiceId: "Kore",
    name: "Gemini Female",
  },
  male: {
    provider: "gemini",
    voiceId: "Charon",
    name: "Gemini Male",
  },
  edge_nilar: {
    provider: "edge",
    voiceId: "my-MM-NilarNeural",
    name: "Nilar - Myanmar Female",
  },
  edge_thiha: {
    provider: "edge",
    voiceId: "my-MM-ThihaNeural",
    name: "Thiha - Myanmar Male",
  },
};

const MODELS = [
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts",
];

const benched = new Map();

async function synthesizeGemini(text, voiceName) {
  const now = Date.now();

  const order = [...MODELS].sort(
    (a, b) =>
      (benched.get(a) > now) - (benched.get(b) > now)
  );

  let failure;

  for (const model of order) {
    try {
      const res = await request(
        "Gemini",
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "x-goog-api-key": key("GEMINI_API_KEY"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text }],
              },
            ],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
          }),
          retries: 1,
          seconds: 90,
        }
      );

      const part = res.candidates?.[0]?.content?.parts?.find(
        (p) => p.inlineData
      )?.inlineData;

      if (part) {
        return {
          audio: Buffer.from(part.data, "base64"),
          raw: !/wav/i.test(part.mimeType || ""),
        };
      }

      failure = new UserError(
        "Gemini က အသံပြန်မပေးနိုင်ပါ။",
        502
      );
    } catch (err) {
      if (
        ![0, 404, 429, 500, 502, 503, 504].includes(err.upstream)
      ) {
        throw err;
      }

      benched.set(model, Date.now() + 10 * 60_000);
      failure = err;
    }
  }

  throw failure;
}

export async function synthesize(text, voice = "female") {
  const cleanText = String(text || "").trim();

  if (!cleanText) {
    throw new UserError("အသံထုတ်မည့် စာသားထည့်ပါ။", 400);
  }

  const selected = VOICES[voice];

  if (!selected) {
    throw new UserError("အသံရွေးချယ်မှု မမှန်ပါ။", 400);
  }

  if (selected.provider === "edge") {
    return synthesizeEdgeTts(cleanText, selected.voiceId);
  }

  if (selected.provider === "gemini") {
    return synthesizeGemini(cleanText, selected.voiceId);
  }

  throw new UserError("TTS provider မတွေ့ပါ။", 400);
}