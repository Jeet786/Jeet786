import type { Env } from '../_lib/env';
import { errorResponse, HttpError, json, readJson, SECURITY_HEADERS } from '../_lib/http';
import { hashIp, newId } from '../_lib/crypto';
import { enforceRateLimit } from '../_lib/ratelimit';
import { assertPublicOrigin } from '../_lib/guard';
import { throwIfErrors, validateObject } from '../_lib/validate';

/**
 * Public: stores a copy of a contact-form submission for the admin inbox.
 * The browser also sends the message to Web3Forms exactly as before, so email
 * delivery does not depend on this endpoint.
 * Returns only { ok: true } — nothing stored is ever readable from here.
 */
const HEADERS = { ...SECURITY_HEADERS, 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };
const SUBJECTS = ['Job Opportunity', 'Freelance Project', 'Consultation', 'Collaboration', 'Other'];

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const requestId = crypto.randomUUID();
  try {
    if (request.method !== "POST") {
      throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    }
    assertPublicOrigin(request, env);
    const ipHash = await hashIp(request, env.IP_HASH_SALT);
    await enforceRateLimit(env, 'contact', ipHash, 5, 600);

    const body = await readJson<Record<string, unknown>>(request, 16 * 1024);
    const botcheck = body?.botcheck;
    if (body && typeof body === 'object') delete body.botcheck;

    const { values, errors } = await validateObject(body, {
      name: { type: 'string', max: 100, required: true },
      email: { type: 'email', required: true },
      subject: { type: 'enum', values: SUBJECTS },
      message: { type: 'text', max: 5000, required: true },
      source_path: { type: 'string', max: 200, pattern: /^\/[A-Za-z0-9/_.-]*$/ },
    });
    throwIfErrors(errors);

    // Honeypot ticked: store as spam, answer like a success so bots learn nothing.
    const isSpam = botcheck === true || botcheck === 'on' || botcheck === 1 ? 1 : 0;
    await env.DB.prepare(
      `INSERT INTO enquiries (id, name, email, subject, message, source_path, ip_hash, user_agent, is_spam)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId(), values.name, values.email, values.subject ?? 'Other', values.message, values.source_path ?? null,
      ipHash, (request.headers.get('User-Agent') ?? '').slice(0, 300), isSpam,
    ).run();

    return json({ ok: true }, 201, HEADERS);
  } catch (err) {
    return errorResponse(err, requestId, HEADERS);
  }
};
