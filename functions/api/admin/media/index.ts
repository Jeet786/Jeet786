import type { Env, RequestData } from '../../../_lib/env';
import { HttpError, json } from '../../../_lib/http';
import { likePattern, parsePaging } from '../../../_lib/validate';
import { newId } from '../../../_lib/crypto';
import { auditStmt } from '../../../_lib/audit';
import { detectType, digest, imageSize, mediaUrl, readUpload, requireBucket, safeFilename } from '../../../_lib/media';

const COLUMNS = 'id, r2_key, legacy_path, original_filename, mime_type, kind, size_bytes, width, height, alt_text, description, created_at, updated_at';
const SORTS: Record<string, string> = { created_at: 'created_at', original_filename: 'original_filename', size_bytes: 'size_bytes' };

/** GET /api/admin/media?q=&kind=image|document&sort=&dir=&page=&limit= */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env }) => {
  const url = new URL(request.url);
  const { limit, page, offset } = parsePaging(url);
  const where = ['deleted_at IS NULL'];
  const binds: unknown[] = [];
  const kind = url.searchParams.get('kind');
  if (kind) {
    if (!['image', 'document'].includes(kind)) throw new HttpError(422, 'validation_failed', 'Unknown kind filter.');
    where.push('kind = ?'); binds.push(kind);
  }
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q) {
    where.push("(original_filename LIKE ? ESCAPE '\\' OR alt_text LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
    const p = likePattern(q); binds.push(p, p, p);
  }
  const sort = SORTS[url.searchParams.get('sort') ?? ''] ?? 'created_at';
  const dir = url.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC';
  const w = where.join(' AND ');
  const [rows, count] = await env.DB.batch([
    env.DB.prepare(`SELECT ${COLUMNS} FROM media WHERE ${w} ORDER BY ${sort} ${dir}, id LIMIT ? OFFSET ?`).bind(...binds, limit, offset),
    env.DB.prepare(`SELECT count(*) AS n FROM media WHERE ${w}`).bind(...binds),
  ]);
  const items = (rows.results as Record<string, unknown>[]).map((r) => ({ ...r, url: mediaUrl(r as never) }));
  return json({ items, total: (count.results[0] as { n: number }).n, page, limit });
};

/** POST multipart/form-data: file, alt_text, description */
export const onRequestPost: PagesFunction<Env, string, RequestData> = async ({ request, env, data }) => {
  const bucket = requireBucket(env);
  const { file, alt, description } = await readUpload(request);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectType(bytes);
  if (!type) throw new HttpError(415, 'unsupported_file', 'Only JPG, PNG, WebP, AVIF, GIF and PDF files are allowed.');

  const id = newId();
  const key = `uploads/${new Date().getUTCFullYear()}/${id}.${type.ext}`;
  const sha = await digest(bytes);
  const size = type.kind === 'image' ? imageSize(bytes, type.mime) : null;
  await bucket.put(key, bytes, { httpMetadata: { contentType: type.mime }, customMetadata: { sha256: sha } });
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO media (id, r2_key, original_filename, mime_type, kind, size_bytes, width, height, sha256, alt_text, description, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, key, safeFilename(file.name), type.mime, type.kind, bytes.byteLength, size?.width ?? null, size?.height ?? null, sha, alt, description, data.admin!.email),
      auditStmt(env, data.admin!.email, 'upload', 'media', id, { mime: type.mime, bytes: bytes.byteLength }, data.ipHash as string),
    ]);
  } catch (e) {
    await bucket.delete(key); // never leave an orphaned object
    throw e;
  }
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM media WHERE id = ?`).bind(id).first<Record<string, unknown>>();
  return json({ item: { ...row, url: mediaUrl(row as never) } }, 201);
};
