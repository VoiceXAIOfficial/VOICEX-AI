// Telegram Mini App sign-in: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import { createHmac, timingSafeEqual } from "node:crypto";
import { UserError } from "./errors.js";

const MAX_AGE = 24 * 3600;
const hmac = (secret, data) => createHmac("sha256", secret).update(data).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

function token() {
  if (!process.env.TELEGRAM_BOT_TOKEN) throw new UserError("TELEGRAM_BOT_TOKEN is not set on the server.", 503);
  return process.env.TELEGRAM_BOT_TOKEN;
}

/** Returns the Telegram user from the Authorization header, or throws. */
export function authenticate(req, now = Date.now() / 1000) {
  const denied = new UserError("Open VoiceX AI from Telegram to use it. If it is already open, close it and open it again.", 401);
  const [scheme, initData] = (req.headers.authorization || "").split(/ (.*)/s);
  if (scheme !== "tma" || !initData) throw denied;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash") || "";
  params.delete("hash");
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  if (!same(hmac(hmac("WebAppData", token()), check), Buffer.from(hash, "hex"))) throw denied;
  const age = now - Number(params.get("auth_date"));
  if (!(age < MAX_AGE && age > -300)) throw denied;
  let user;
  try {
    user = JSON.parse(params.get("user"));
  } catch {
    throw denied;
  }
  if (!Number.isSafeInteger(user?.id)) throw denied;
  const allowed = (process.env.ALLOWED_TELEGRAM_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(String(user.id))) throw new UserError("This app is private. Your Telegram account is not on its list.", 403);
  return user;
}

// Video players and Telegram's downloader cannot send headers, so files use short-lived signed links.
const signature = (value) => hmac(hmac("VoiceXFiles", token()), value);

export function signFile(jobId, file, ttl = 3600) {
  const expires = Math.floor(Date.now() / 1000) + ttl;
  return `/files/${jobId}/${file}?expires=${expires}&sig=${signature(`${jobId}/${file}/${expires}`).toString("hex")}`;
}

export function checkFile(jobId, file, query) {
  const expires = Number(query.get("expires"));
  return expires > Date.now() / 1000 && same(signature(`${jobId}/${file}/${expires}`), Buffer.from(query.get("sig") || "", "hex"));
}

const ttsSignature = (value) => hmac(hmac("VoiceXTtsWav", token()), value);

export function signTtsFile(resultId, userId, ttl = 120) {
  const expires = Math.floor(Date.now() / 1000) + ttl;
  const sig = ttsSignature(`${resultId}/${userId}/${expires}`).toString("hex");
  return {
    url: `/tts-files/${resultId}/wav?expires=${expires}&sig=${sig}`,
    expiresAt: expires * 1000,
  };
}

export function checkTtsFile(resultId, userId, query) {
  const expires = Number(query.get("expires"));
  return expires > Date.now() / 1000 && same(ttsSignature(`${resultId}/${userId}/${expires}`), Buffer.from(query.get("sig") || "", "hex"));
}
