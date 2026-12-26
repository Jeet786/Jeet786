import type { Env, RequestData } from '../../../../_lib/env';
import { HttpError, json, readJson } from '../../../../_lib/http';
import { auditStmt } from '../../../../_lib/audit';
import { nowIso } from '../../../../_lib/crypto';
import { throwIfErrors, validateObject } from '../../../../_lib/validate';
import { findUsage, mediaUrl, requireBucket } from '../../../../_lib/media';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const COLUMNS = 'id, r2_key, legacy_path, original_filename, mime_type, kind, size_bytes, width, height, sha256, alt_text, description, created_by, created_at, updated_at';

async function load(env: Env, params: Record<string, string | string[]>) {
  const id = String(params.id);
  if (!ID.test(id)) throw new HttpError(404, 'not_found', 'Media not found.');
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM media WHERE id = ? AND deleted_at IS NULL`).bind(id).first<Record<string, unknown>>();
  if (!row) throw new HttpError(404, 'not_found', 'Media not found.');
  return row;
}

/** GET: details plus where the item is used. */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env, params }) => {
  const row = await load(env, params);
  return json({ item: { ...row, url: mediaUrl(row as never) }, usage: await findUsage(env, row.id as string) });
};

/** PATCH { alt_text?, description?, expected_updated_at } */
export const onRequestPatch: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const row = await load(env, params);
  const body = await readJson<Record<string, unknown>>(request, 8 * 1024);
  const expected = body?.expected_updated_at;
  if (typeof expected !== 'string') throw new HttpError(428, 'precondition_required', 'expected_updated_at is required.');
  if (expected !== row.updated_at) throw new HttpError(409, 'edit_conflict', 'This item was changed elsewhere. Reload it before saving.');
  delete body.expected_updated_at;
  const { values, errors } = await validateObject(body, { alt_text: { type: 'string', max: 300 }, description: { type: 'text', max: 1000 } });
  throwIfErrors(errors);
  await env.DB.batch([
    env.DB.prepare('UPDATE media SET alt_text = ?, description = ?, updated_at = ? WHERE id = ? AND updated_at = ?')
      .bind(values.alt_text ?? '', values.description ?? null, nowIso(), row.id, row.updated_at),
    auditStmt(env, data.admin!.email, 'media_update', 'media', row.id as string, undefined, data.ipHash as string),
  ]);
  const updated = await load(env, params);
  return json({ item: { ...updated, url: mediaUrl(updated as never) } });
};

/** DELETE { confirm: true } — refused while the item is used anywhere. */
export const onRequestDelete: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const row = await load(env, params);
  const body = await readJson<{ confirm?: unknown }>(request, 1024);
  if (body?.confirm !== true) throw new HttpError(422, 'confirmation_required', 'Deletion must be confirmed.');
  if (row.legacy_path && !row.r2_key) throw new HttpError(409, 'legacy_file', 'This image is part of the static site and cannot be deleted here.');
  const usage = await findUsage(env, row.id as string);
  if (usage.length) {
    const onlyHistory = usage.every((u) => u.historical);
    throw new HttpError(409, 'in_use', onlyHistory
      ? 'An earlier published version uses this file, so it is kept to make rolling back to that version possible.'
      : 'This file is still used. Remove it from these items first.', { usage });
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE media SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(nowIso(), nowIso(), row.id),
    auditStmt(env, data.admin!.email, 'media_delete', 'media', row.id as string, { key: row.r2_key }, data.ipHash as string),
  ]);
  if (row.r2_key) await requireBucket(env).delete(row.r2_key as string);
  return json({ ok: true });
};
