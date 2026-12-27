import { UserError } from "./errors.js";

/**
 * fetch with a time limit and a bounded number of retries, so no call can hang a job.
 * Returns the response body as parsed JSON.
 */
export async function request(service, url, { retries = 2, seconds = 90, ...options } = {}) {
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let text = "";
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(seconds * 1000) });
      status = res.status;
      text = await res.text();
      if (res.ok) return JSON.parse(text);
    } catch (err) {
      console.error(service, err.message);
    }
    if (status) console.error(service, status, text.replace(/(sk-)?[A-Za-z0-9_*-]{24,}/g, "[redacted]").slice(0, 400));
    // A used-up daily or account quota will not recover by retrying.
    const exhausted = status === 429 && /PerDay|insufficient_quota/.test(text);
    const retryable = !status || status >= 500 || (status === 429 && !exhausted);
    if (retryable && attempt < retries) {
      const asked = Number(text.match(/"retryDelay":\s*"(\d+)/)?.[1]);
      await new Promise((r) => setTimeout(r, Math.min(asked || 3 * 2 ** attempt, 40) * 1000));
      continue;
    }
    const message =
      status === 401 || status === 403 || /API_KEY_INVALID/.test(text)
        ? `${service} rejected the server's API key. The app owner needs to replace it.`
        : status === 429
          ? `${service}'s quota or rate limit is used up. The app owner needs to check billing.`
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
