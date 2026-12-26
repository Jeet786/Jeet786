import type { Env, RequestData } from '../../../../_lib/env';
import { HttpError, json } from '../../../../_lib/http';
import { auditStmt } from '../../../../_lib/audit';
import { newId, nowIso } from '../../../../_lib/crypto';
import { detectType, digest, findUsage, imageSize, mediaUrl, readUpload, requireBucket, safeFilename } from '../../../../_lib/media';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

async function row(env: Env, params: Record<string, string | string[]>) {
  const id = String(params.id);
  if (!ID.test(id)) throw new HttpError(404, 'not_found', 'Media not found.');
  const r = await env.DB.prepare('SELECT * FROM media WHERE id = ? AND deleted_at IS NULL').bind(id).first<Record<string, unknown>>();
  if (!r) throw new HttpError(404, 'not_found', 'Media not found.');
  return r;
}

/** GET: the file itself, for admin thumbnails and previews. */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env, params }) => {
  const r = await row(env, params);
  if (!r.r2_key) {
    return env.ASSETS.fetch(new Request(new URL(`/${r.legacy_path}`, request.url)));
  }
  const obj = await requireBucket(env).get(r.r2_key as string);
  if (!obj) throw new HttpError(404, 'not_found', 'File missing from storage.');
  return new Response(obj.body, {
    headers: {
      'Content-Type': r.mime_type as string,
      'Content-Disposition': r.kind === 'document' ? 'attachment' : 'inline',
    },
  });
};

/**
 * PUT multipart: file, confirm_live_replace?
 * Replaces the file but keeps the media id, so every reference follows.
 * If the item is shown on the live site, replacing it changes the live site
 * immediately, so that needs explicit confirmation.
 */
export const onRequestPut: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const r = await row(env, params);
  const bucket = requireBucket(env);
  const { file, form } = await readUpload(request);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectType(bytes);
  if (!type) throw new HttpError(415, 'unsupported_file', 'Only JPG, PNG, WebP, AVIF, GIF and PDF files are allowed.');
  if (type.kind !== r.kind) throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { file: `Replace an ${r.kind} with another ${r.kind}.` } });

  const live = (await findUsage(env, r.id as string)).filter((u) => u.live);
  if (live.length && form.get('confirm_live_replace') !== 'yes') {
    throw new HttpError(409, 'confirmation_required', 'This file is on the live site. Replacing it changes the live site immediately.', { usage: live, confirmation: 'confirm_live_replace' });
  }

  const key = `uploads/${new Date().getUTCFullYear()}/${r.id}-${newId()}.${type.ext}`;
  const sha = await digest(bytes);
  const size = type.kind === 'image' ? imageSize(bytes, type.mime) : null;
  await bucket.put(key, bytes, { httpMetadata: { contentType: type.mime }, customMetadata: { sha256: sha } });
  try {
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE media SET r2_key = ?, original_filename = ?, mime_type = ?, size_bytes = ?, width = ?, height = ?, sha256 = ?, updated_at = ? WHERE id = ?',
      ).bind(key, safeFilename(file.name), type.mime, bytes.byteLength, size?.width ?? null, size?.height ?? null, sha, nowIso(), r.id),
      auditStmt(env, data.admin!.email, 'media_replace', 'media', r.id as string, { live: live.length > 0 }, data.ipHash as string),
      // Live pages embed the file's URL (which includes its checksum): re-render them.
      ...(live.length ? [env.DB.prepare(
        `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('publish_version', '1', ?)
         ON CONFLICT (key) DO UPDATE SET value_json = CAST(CAST(value_json AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at`,
      ).bind(nowIso())] : []),
    ]);
  } catch (e) {
    await bucket.delete(key);
    throw e;
  }
  if (r.r2_key) await bucket.delete(r.r2_key as string);
  const updated = await env.DB.prepare('SELECT * FROM media WHERE id = ?').bind(r.id).first<Record<string, unknown>>();
  return json({ item: { ...updated, url: mediaUrl(updated as never) } });
};
