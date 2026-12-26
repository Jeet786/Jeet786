import type { Env } from './env';
import { HttpError } from './http';

const SAFE_METHODS = new Set(['GET', 'HEAD']);
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_VALUE = 'portfolio-admin';

/**
 * CSRF defence for state-changing admin requests:
 *  - Origin must be present and equal to this site's origin
 *  - a custom header must be present (cannot be sent cross-site without CORS,
 *    and no CORS is ever granted)
 * JSON bodies are additionally enforced by readJson().
 */
export function assertSameOriginWrite(request: Request): void {
  if (SAFE_METHODS.has(request.method)) return;
  const origin = request.headers.get('Origin');
  const self = new URL(request.url).origin;
  if (!origin || origin !== self) throw new HttpError(403, 'bad_origin', 'Cross-site request rejected.');
  if (request.headers.get(CSRF_HEADER) !== CSRF_VALUE) throw new HttpError(403, 'csrf_header_missing', 'Missing request header.');
}

/** Public endpoints (contact form): same-origin browsers only, no CORS. */
export function assertPublicOrigin(request: Request, env: Env): void {
  const origin = request.headers.get('Origin');
  const allowed = new Set([new URL(request.url).origin]);
  if (env.SITE_ORIGIN) {
    const site = new URL(env.SITE_ORIGIN);
    allowed.add(site.origin);
    allowed.add(`${site.protocol}//www.${site.host}`);
  }
  if (!origin || !allowed.has(origin)) throw new HttpError(403, 'bad_origin', 'Cross-site request rejected.');
}
