import type { Env, RequestData } from '../_lib/env';
import { HttpError, PRIVATE_HEADERS, withHeaders } from '../_lib/http';
import { requireAdmin } from '../_lib/auth';
import { hashIp } from '../_lib/crypto';
import { enforceRateLimit } from '../_lib/ratelimit';

/**
 * Protects /admin and everything below it (the admin app and private previews).
 * Cloudflare Access is the front door; this re-verifies the identity so a
 * misconfigured Access policy can never expose the admin.
 */
export const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const HEADERS = { ...PRIVATE_HEADERS, 'Content-Security-Policy': ADMIN_CSP };

function page(status: number, title: string, message: string): Response {
  const body = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow">
<title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#0b0e14;color:#dde2ee;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem}p{color:#8b95a8}</style></head>
<body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...HEADERS } });
}

export const onRequest: PagesFunction<Env, string, RequestData> = async (ctx) => {
  try {
    const ipHash = await hashIp(ctx.request, ctx.env.IP_HASH_SALT);
    try {
      ctx.data.admin = await requireAdmin(ctx.request, ctx.env);
    } catch (err) {
      if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
        await enforceRateLimit(ctx.env, 'authfail', ipHash, 30, 600);
      }
      throw err;
    }
    return withHeaders(await ctx.next(), HEADERS);
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status === 401) return page(401, 'Sign-in required', 'Please sign in through the site\u2019s secure login.');
      if (err.status === 403) return page(403, 'Access denied', 'This account is not allowed to use the admin.');
      if (err.status === 429) return page(429, 'Too many attempts', 'Please wait a few minutes and try again.');
    }
    console.error('admin middleware', err);
    return page(500, 'Something went wrong', 'Please try again later.');
  }
};
