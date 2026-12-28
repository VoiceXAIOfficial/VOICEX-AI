import { UserError } from "./errors.js";

/**
 * fetch with a time limit and a bounded number of retries, so no call can hang a job.
 * Returns the response body as parsed JSON, or as a Buffer with `binary`.
 */
export async function request(service, url, { retries = 2, seconds = 90, binary = false, ...options } = {}) {
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let text = "";
    let retryAfter = 0;
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(seconds * 1000) });
      status = res.status;
      retryAfter = Number(res.headers.get("retry-after")) || 0;
      if (res.ok && binary) return Buffer.from(await res.arrayBuffer());
      text = await res.text();
      if (res.ok) return JSON.parse(text);
    } catch (err) {
      console.error(service, err.message);
    }
    // A 2xx whose body broke off is a failed connection, not a refusal.
    if (status >= 200 && status < 300) status = 0;
    if (status) console.error(service, status, text.replace(/[A-Za-z0-9_*-]{24,}/g, "[redacted]").slice(0, 400));
    // A used-up daily or account quota will not recover by retrying.
    const exhausted = status === 429 && /PerDay|quota|credit/i.test(text);
    const retryable = !status || status >= 500 || (status === 429 && !exhausted);
    if (retryable && attempt < retries) {
      const asked = retryAfter || Number(text.match(/"retryDelay":\s*"(\d+)/)?.[1]);
      await new Promise((r) => setTimeout(r, Math.min(asked || 3 * 2 ** attempt, 40) * 1000));
      continue;
    }
    const message =
      status === 401 || /API_KEY_INVALID|API key expired/i.test(text)
        ? `${service} rejected the server's API key. It is invalid or expired, and the app owner needs to replace it.`
        : status === 402 || /insufficient.{0,3}credits/i.test(text)
          ? `${service} has no credits left. The app owner needs to check the account.`
          : status === 403
            ? `${service} denied access. The key may be expired, or the account's plan does not allow this.`
            : status === 429
              ? `${service}'s usage limit is reached. Try again later.`
              : !status || status >= 500
                ? `${service} is not responding right now. Try again in a few minutes.`
                : `${service} refused the request (HTTP ${status}).`;
    throw Object.assign(new UserError(message, 502), { service, upstream: status });
  }
}

export function key(name) {
  if (!process.env[name]) throw new UserError(`${name} is not set on the server.`, 503);
  return process.env[name];
}
