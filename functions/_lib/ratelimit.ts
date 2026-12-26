import type { Env } from './env';
import { HttpError } from './http';

/**
 * Fixed-window rate limiter stored in D1 (atomic upsert).
 * Throws 429 with Retry-After details when the limit is exceeded.
 */
export async function enforceRateLimit(
  env: Env,
  scope: string,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const nowS = Math.floor(Date.now() / 1000);
  const window = Math.floor(nowS / windowSeconds);
  const windowStart = new Date(window * windowSeconds * 1000).toISOString();
  const bucket = `${scope}:${key}:${window}`;

  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, count, window_start) VALUES (?, 1, ?)
     ON CONFLICT (bucket) DO UPDATE SET count = count + 1
     RETURNING count`,
  ).bind(bucket, windowStart).first<{ count: number }>();

  // Opportunistic cleanup of old windows (about 1 in 50 requests).
  if (Math.random() < 0.02) {
    await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')").run();
  }

  if ((row?.count ?? 0) > limit) {
    const retryAfter = (window + 1) * windowSeconds - nowS;
    throw new HttpError(429, 'rate_limited', 'Too many requests. Please try again later.', { retryAfter });
  }
}
