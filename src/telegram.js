// The few Bot API calls the app needs.
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { UserError } from "./errors.js";

async function call(method, body, seconds = 30) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(seconds * 1000),
  });
  return res.json();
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
    console.error("Telegram", res.error_code, res.description);
    throw new UserError(res.error_code === 403 ? "Press Start in the bot's chat first, then try again." : "Telegram could not send the video.", 502);
  }
}

/** Point the bot's menu button at the deployed app. Runs only where APP_URL is set. */
export async function setMenuButton(url) {
  const res = await call("setChatMenuButton", { menu_button: { type: "web_app", text: "VoiceX AI", web_app: { url } } });
  if (!res.ok) console.error("Telegram menu button:", res.description);
  else console.log("Telegram menu button set to", url);
}
