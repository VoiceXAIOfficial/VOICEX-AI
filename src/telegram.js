// The few Bot API calls the app needs.
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { UserError } from "./errors.js";

function sanitizeTelegramError(message) {
  let text = String(message || "Unknown Telegram error");
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (token) text = text.replaceAll(token, "[redacted]");
  return text.slice(0, 300);
}

async function call(method, body, seconds = 30) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new UserError("TELEGRAM_BOT_TOKEN is not set on the server.", 503);
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
      body: body instanceof FormData ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(seconds * 1000),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new UserError("Telegram request timed out. Please try again.", 504);
    }
    console.error("Telegram request failed.", error?.name || "Error");
    throw new UserError("Could not reach Telegram right now. Please try again.", 502);
  }
  try {
    return await res.json();
  } catch {
    throw new UserError("Telegram returned an unexpected response.", 502);
  }
}

/** Send the finished video to the user's chat with the bot. */
export async function sendVideo(chatId, file, name) {
  if ((await stat(file)).size > 50e6) throw new UserError("That video is over Telegram's 50 MB limit for bots. Download it instead.");
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", "VoiceX AI · မြန်မာ");
  form.set("video", await openAsBlob(file, { type: "video/mp4" }), name);
  const res = await call("sendVideo", form, 180);
  if (!res.ok) {
    console.error("Telegram", res.error_code, sanitizeTelegramError(res.description));
    throw new UserError(res.error_code === 403 ? "Press Start in the bot's chat first, then try again." : "Telegram could not send the video.", 502);
  }
}

/** Send a generated MP3 audio file to the authenticated user's chat with the bot. */
export async function sendAudio(chatId, file, name, { caption = "VoiceX AI · မြန်မာ TTS", title = "VoiceX AI TTS", performer = "VoiceX AI" } = {}) {
  if (!Number.isSafeInteger(chatId)) throw new UserError("Telegram sign-in is required.", 401);
  const { size } = await stat(file).catch(() => ({ size: 0 }));
  if (!size) throw new UserError("Generated audio file is unavailable.", 404);
  if (size > 50e6) throw new UserError("That audio is over Telegram's 50 MB limit for bots. Download it instead.", 413);

  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption);
  form.set("title", title);
  form.set("performer", performer);
  form.set("audio", await openAsBlob(file, { type: "audio/mpeg" }), name);
  const res = await call("sendAudio", form, 180);
  if (!res?.ok) {
    console.error("Telegram", res?.error_code, sanitizeTelegramError(res?.description));
    if (res?.error_code === 403) {
      throw new UserError("Press Start in the bot's chat first, then try again.", 502);
    }
    if (res?.error_code === 429) {
      throw new UserError("Telegram rate limit reached. Please try again shortly.", 429);
    }
    throw new UserError("Telegram could not send the audio.", 502);
  }
  return { messageId: res.result?.message_id ?? null };
}

/** Point the bot's menu button at the deployed app. Runs only where APP_URL is set. */
export async function setMenuButton(url) {
  const res = await call("setChatMenuButton", { menu_button: { type: "web_app", text: "VoiceX AI", web_app: { url } } });
  if (!res.ok) console.error("Telegram menu button:", sanitizeTelegramError(res.description));
  else console.log("Telegram menu button set to", url);
}
