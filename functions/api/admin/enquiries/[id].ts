import type { Env, RequestData } from '../../../_lib/env';
import { HttpError, json, readJson } from '../../../_lib/http';
import { auditStmt } from '../../../_lib/audit';
import { nowIso } from '../../../_lib/crypto';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function idOf(params: Record<string, string | string[]>) {
  const id = String(params.id);
  if (!ID.test(id)) throw new HttpError(404, 'not_found', 'Enquiry not found.');
  return id;
}

export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env, params }) => {
  const row = await env.DB.prepare(
    'SELECT id, name, email, subject, message, source_path, status, is_spam, created_at, read_at, archived_at FROM enquiries WHERE id = ?',
  ).bind(idOf(params)).first();
  if (!row) throw new HttpError(404, 'not_found', 'Enquiry not found.');
  return json({ item: row });
};

/** PATCH body: { status?: 'new'|'read'|'archived', is_spam?: boolean } */
export const onRequestPatch: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const id = idOf(params);
  const body = await readJson<{ status?: unknown; is_spam?: unknown }>(request, 1024);
  const sets: string[] = [];
  const binds: unknown[] = [];
  const now = nowIso();
  if (body.status !== undefined) {
    if (body.status === 'read') { sets.push("status = 'read'", 'read_at = coalesce(read_at, ?)', 'archived_at = NULL'); binds.push(now); }
    else if (body.status === 'new') { sets.push("status = 'new'", 'read_at = NULL', 'archived_at = NULL'); }
    else if (body.status === 'archived') { sets.push("status = 'archived'", 'archived_at = ?'); binds.push(now); }
    else throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { status: 'Must be new, read or archived.' } });
  }
  if (body.is_spam !== undefined) {
    if (typeof body.is_spam !== 'boolean') throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { is_spam: 'Must be true or false.' } });
    sets.push('is_spam = ?');
    binds.push(body.is_spam ? 1 : 0);
  }
  if (!sets.length) throw new HttpError(422, 'validation_failed', 'Nothing to update.');
  const [upd] = await env.DB.batch([
    env.DB.prepare(`UPDATE enquiries SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, id),
    auditStmt(env, data.admin!.email, 'enquiry_update', 'enquiry', id, { status: body.status, is_spam: body.is_spam }, data.ipHash as string),
  ]);
  if (!upd.meta.changes) throw new HttpError(404, 'not_found', 'Enquiry not found.');
  return json({ ok: true });
};

/** DELETE body: { confirm: "DELETE" } — permanent. */
export const onRequestDelete: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const id = idOf(params);
  const body = await readJson<{ confirm?: unknown }>(request, 1024);
  if (body?.confirm !== 'DELETE') {
    throw new HttpError(422, 'confirmation_required', 'Permanent deletion must be confirmed.', { phrase: 'DELETE' });
  }
  const [del] = await env.DB.batch([
    env.DB.prepare('DELETE FROM enquiries WHERE id = ?').bind(id),
    auditStmt(env, data.admin!.email, 'enquiry_delete', 'enquiry', id, undefined, data.ipHash as string),
  ]);
  if (!del.meta.changes) throw new HttpError(404, 'not_found', 'Enquiry not found.');
  return json({ ok: true });
};
