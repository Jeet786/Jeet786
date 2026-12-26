import type { AdminIdentity, Env } from './env';
import { HttpError } from './http';
import { newId, nowIso } from './crypto';

/**
 * Cloudflare Access verification.
 *
 * Access sits in front of /admin and /api/admin and injects a signed JWT in the
 * Cf-Access-Jwt-Assertion header. We never trust that the request "came through
 * Access": every protected request re-verifies the token here:
 *   1. RS256 signature against the team's published keys
 *   2. iss === team domain, aud contains our application AUD
 *   3. exp / nbf / iat within a small clock skew
 *   4. email claim is in ADMIN_EMAILS and active in admin_users
 * Missing configuration fails closed.
 */

interface Jwk extends JsonWebKey { kid?: string }
interface JwtHeader { alg?: string; kid?: string; typ?: string }
interface JwtPayload {
  iss?: string; aud?: string | string[]; exp?: number; nbf?: number; iat?: number;
  email?: string; sub?: string; type?: string; identity_nonce?: string;
}

const CLOCK_SKEW_S = 60;
const KEY_CACHE_TTL_MS = 10 * 60 * 1000;
let keyCache: { source: string; fetchedAt: number; keys: Map<string, CryptoKey> } | null = null;

const unauthorized = (reason: string) => new HttpError(401, 'unauthorized', 'Authentication required.', { reason });
const forbidden = () => new HttpError(403, 'forbidden', 'You do not have access to this resource.');

function b64urlDecode(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw unauthorized('malformed_token');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson<T>(part: string): T {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlDecode(part))) as T;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw unauthorized('malformed_token');
  }
}

export function isLocalDev(env: Env, request: Request): boolean {
  if (env.ENVIRONMENT !== 'development') return false;
  const host = new URL(request.url).hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

function teamDomain(env: Env): string {
  const d = (env.CF_ACCESS_TEAM_DOMAIN ?? '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(d)) {
    throw new HttpError(500, 'server_misconfigured', 'Authentication is not configured.');
  }
  return d;
}

async function importKeys(jwks: { keys?: Jwk[] }): Promise<Map<string, CryptoKey>> {
  const map = new Map<string, CryptoKey>();
  for (const jwk of jwks.keys ?? []) {
    if (jwk.kty !== 'RSA' || !jwk.kid) continue;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    map.set(jwk.kid, key);
  }
  return map;
}

async function getKeys(env: Env, request: Request, forceRefresh = false): Promise<Map<string, CryptoKey>> {
  let source: string;
  let load: () => Promise<{ keys?: Jwk[] }>;
  if (isLocalDev(env, request) && env.DEV_ACCESS_JWKS) {
    source = 'dev';
    load = async () => JSON.parse(env.DEV_ACCESS_JWKS as string);
  } else {
    source = `${teamDomain(env)}/cdn-cgi/access/certs`;
    load = async () => {
      let res: Response;
      try {
        res = await fetch(source, { cf: { cacheTtl: 300 } } as RequestInit);
      } catch {
        throw new HttpError(503, 'auth_unavailable', 'Authentication service is unavailable.');
      }
      if (!res.ok) throw new HttpError(503, 'auth_unavailable', 'Authentication service is unavailable.');
      return res.json();
    };
  }
  if (!forceRefresh && keyCache && keyCache.source === source && Date.now() - keyCache.fetchedAt < KEY_CACHE_TTL_MS) {
    return keyCache.keys;
  }
  const keys = await importKeys(await load());
  keyCache = { source, fetchedAt: Date.now(), keys };
  return keys;
}

export async function verifyAccessJwt(token: string, env: Env, request: Request): Promise<JwtPayload> {
  const aud = (env.CF_ACCESS_AUD ?? '').trim();
  if (!aud) throw new HttpError(500, 'server_misconfigured', 'Authentication is not configured.');
  const expectedIss = teamDomain(env);

  const parts = token.split('.');
  if (parts.length !== 3 || token.length > 8192) throw unauthorized('malformed_token');
  const header = decodeJson<JwtHeader>(parts[0]);
  const payload = decodeJson<JwtPayload>(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) throw unauthorized('unsupported_algorithm');

  let keys = await getKeys(env, request);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await getKeys(env, request, true); // keys may have rotated
    key = keys.get(header.kid);
  }
  if (!key) throw unauthorized('unknown_key');

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw unauthorized('bad_signature');

  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== expectedIss) throw unauthorized('bad_issuer');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw unauthorized('bad_audience');
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_S < now) throw unauthorized('expired');
  if (typeof payload.nbf === 'number' && payload.nbf - CLOCK_SKEW_S > now) throw unauthorized('not_yet_valid');
  if (typeof payload.iat === 'number' && payload.iat - CLOCK_SKEW_S > now) throw unauthorized('issued_in_future');
  // Service tokens have no email and are not accepted for the admin.
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) throw unauthorized('no_identity');
  return payload;
}

export function allowedEmails(env: Env): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes('@')),
  );
}

/** Full check used by every protected route. Returns the admin identity or throws 401/403. */
export async function requireAdmin(request: Request, env: Env): Promise<AdminIdentity> {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) throw unauthorized('missing_token');
  const payload = await verifyAccessJwt(token, env, request);
  const email = (payload.email as string).toLowerCase();

  const allowed = allowedEmails(env);
  if (allowed.size === 0) throw new HttpError(500, 'server_misconfigured', 'Authentication is not configured.');
  if (!allowed.has(email)) throw forbidden();

  // admin_users mirrors the allow-list and lets an admin be deactivated.
  let row = await env.DB.prepare('SELECT id, role, is_active FROM admin_users WHERE email = ?')
    .bind(email)
    .first<{ id: string; role: 'owner' | 'editor'; is_active: number }>();
  if (!row) {
    const id = newId();
    await env.DB.prepare('INSERT OR IGNORE INTO admin_users (id, email, role, is_active) VALUES (?, ?, ?, 1)')
      .bind(id, email, 'owner')
      .run();
    row = await env.DB.prepare('SELECT id, role, is_active FROM admin_users WHERE email = ?')
      .bind(email)
      .first<{ id: string; role: 'owner' | 'editor'; is_active: number }>();
  }
  if (!row || row.is_active !== 1) throw forbidden();

  // Record last sign-in at most once per minute.
  await env.DB.prepare(
    "UPDATE admin_users SET last_login_at = ? WHERE id = ? AND (last_login_at IS NULL OR last_login_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute'))",
  ).bind(nowIso(), row.id).run();

  return { email, userId: row.id, role: row.role };
}
