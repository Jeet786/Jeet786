/** Errors that are safe to show to the client. Anything else becomes a generic 500. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** Headers for anything private: never cached, never indexed. */
export const PRIVATE_HEADERS: Record<string, string> = {
  ...SECURITY_HEADERS,
  'Cache-Control': 'no-store, private',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export const API_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

export function errorResponse(err: unknown, requestId: string, extra: Record<string, string> = {}): Response {
  if (err instanceof HttpError) {
    return json(
      { error: { code: err.code, message: err.message, details: err.details ?? undefined, requestId } },
      err.status,
      extra,
    );
  }
  // Log the real error server-side only.
  console.error(`[${requestId}]`, err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ''}` : err);
  return json({ error: { code: 'internal_error', message: 'Something went wrong.', requestId } }, 500, extra);
}

/** Reads a JSON body with a hard size limit. Rejects other content types. */
export async function readJson<T = unknown>(request: Request, maxBytes = 256 * 1024): Promise<T> {
  const type = request.headers.get('Content-Type') ?? '';
  if (!/^application\/json(\s*;|$)/i.test(type)) {
    throw new HttpError(415, 'unsupported_media_type', 'Expected application/json.');
  }
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > maxBytes) throw new HttpError(413, 'payload_too_large', 'Request body is too large.');
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new HttpError(413, 'payload_too_large', 'Request body is too large.');
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON.');
  }
}

export function withHeaders(res: Response, headers: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
  return out;
}

export function methodNotAllowed(allowed: string[]): never {
  throw new HttpError(405, 'method_not_allowed', 'Method not allowed.', { allowed });
}
