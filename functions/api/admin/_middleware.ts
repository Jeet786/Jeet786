import type { Env, RequestData } from '../../_lib/env';
import { API_CSP, PRIVATE_HEADERS, errorResponse, HttpError, withHeaders } from '../../_lib/http';
import { requireAdmin } from '../../_lib/auth';
import { hashIp } from '../../_lib/crypto';
import { enforceRateLimit } from '../../_lib/ratelimit';
import { assertSameOriginWrite } from '../../_lib/guard';

/**
 * Runs before EVERY /api/admin/* route, including unknown paths, so nothing
 * under /api/admin is reachable (or enumerable) without a verified identity.
 */
const HEADERS = { ...PRIVATE_HEADERS, 'Content-Security-Policy': API_CSP };

export const onRequest: PagesFunction<Env, string, RequestData> = async (ctx) => {
  const requestId = crypto.randomUUID();
  ctx.data.requestId = requestId;
  try {
    const ipHash = await hashIp(ctx.request, ctx.env.IP_HASH_SALT);
    ctx.data.ipHash = ipHash;

    try {
      ctx.data.admin = await requireAdmin(ctx.request, ctx.env);
    } catch (err) {
      // Throttle repeated authentication failures from one client.
      if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
        await enforceRateLimit(ctx.env, 'authfail', ipHash, 30, 600);
      }
      throw err;
    }

    assertSameOriginWrite(ctx.request);
    if (!['GET', 'HEAD'].includes(ctx.request.method)) {
      await enforceRateLimit(ctx.env, 'adminwrite', ctx.data.admin.userId, 120, 60);
    }

    const res = await ctx.next();
    return withHeaders(res, HEADERS);
  } catch (err) {
    return errorResponse(err, requestId, HEADERS);
  }
};
