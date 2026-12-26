import type { Env } from './env';
import { HttpError } from './http';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export interface DetectedType {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif' | 'image/gif' | 'application/pdf';
  kind: 'image' | 'document';
  ext: string;
}

const ascii = (b: Uint8Array, start: number, len: number) => String.fromCharCode(...b.subarray(start, start + len));

/** Identify a file by its leading bytes. The client's claimed type is never trusted. */
export function detectType(b: Uint8Array): DetectedType | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', kind: 'image', ext: 'jpg' };
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return { mime: 'image/png', kind: 'image', ext: 'png' };
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return { mime: 'image/gif', kind: 'image', ext: 'gif' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { mime: 'image/webp', kind: 'image', ext: 'webp' };
  if (ascii(b, 4, 4) === 'ftyp' && ['avif', 'avis'].includes(ascii(b, 8, 4))) return { mime: 'image/avif', kind: 'image', ext: 'avif' };
  if (ascii(b, 0, 5) === '%PDF-') return { mime: 'application/pdf', kind: 'document', ext: 'pdf' };
  return null;
}

/** Best-effort pixel dimensions for common formats. */
export function imageSize(b: Uint8Array, mime: string): { width: number; height: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (mime === 'image/png') return { width: dv.getUint32(16), height: dv.getUint32(20) };
    if (mime === 'image/gif') return { width: dv.getUint16(6, true), height: dv.getUint16(8, true) };
    if (mime === 'image/webp') {
      const chunk = ascii(b, 12, 4);
      if (chunk === 'VP8X') return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      if (chunk === 'VP8L') {
        const bits = dv.getUint32(21, true);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    }
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        const len = dv.getUint16(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch { /* fall through */ }
  return null;
}

export function safeFilename(name: string): string {
  const cleaned = name.normalize('NFKC').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return cleaned || 'file';
}

export function requireBucket(env: Env): R2Bucket {
  if (!env.MEDIA) throw new HttpError(500, 'server_misconfigured', 'Media storage is not configured.');
  return env.MEDIA;
}

export interface MediaUsage { where: string; id: string; live: boolean; historical?: boolean }

/** SQL that matches a snapshot referencing the media item, by id field or by public URL in HTML. */
const SNAPSHOT_REF = "(r.snapshot_json LIKE ?1 OR r.snapshot_json LIKE ?2)";
const LIVE_REVISION = `(
            r.id IN (SELECT published_revision_id FROM profile WHERE status = 'published')
         OR r.id IN (SELECT published_revision_id FROM page_sections WHERE status = 'published')
         OR r.id IN (SELECT published_revision_id FROM projects WHERE status = 'published' AND deleted_at IS NULL)
         OR r.id IN (SELECT published_revision_id FROM case_studies WHERE status = 'published' AND deleted_at IS NULL)
         OR r.id IN (SELECT published_revision_id FROM experience WHERE status = 'published' AND deleted_at IS NULL)
         OR r.id IN (SELECT published_revision_id FROM consultation_services WHERE status = 'published' AND deleted_at IS NULL))`;
const refBinds = (mediaId: string) => [`%"${mediaId}"%`, `%/media/${mediaId}/%`];

/** True when the public site shows this media item right now (it is in a live snapshot). */
export async function isLiveMedia(env: Env, mediaId: string): Promise<boolean> {
  const row = await env.DB.prepare(`SELECT 1 AS x FROM content_revisions r WHERE r.kind = 'publish' AND ${SNAPSHOT_REF} AND ${LIVE_REVISION} LIMIT 1`)
    .bind(...refBinds(mediaId)).first();
  return !!row;
}

/**
 * Where a media item is referenced: current drafts, the currently published
 * snapshots (`live: true`: the public site shows it right now) and earlier
 * published versions (`historical: true`: needed to roll back to them).
 * Any usage blocks deletion.
 */
export async function findUsage(env: Env, mediaId: string): Promise<MediaUsage[]> {
  const like = `%"${mediaId}"%`;
  const rows = await env.DB.batch([
    env.DB.prepare("SELECT 'profile hero image' AS w, id FROM profile WHERE hero_image_media_id = ?").bind(mediaId),
    env.DB.prepare("SELECT 'project thumbnail' AS w, id FROM projects WHERE thumbnail_media_id = ? AND deleted_at IS NULL").bind(mediaId),
    env.DB.prepare("SELECT 'project gallery' AS w, project_id AS id FROM project_gallery WHERE media_id = ?").bind(mediaId),
    env.DB.prepare("SELECT 'case study hero' AS w, id FROM case_studies WHERE hero_media_id = ? AND deleted_at IS NULL").bind(mediaId),
    env.DB.prepare("SELECT 'case study media' AS w, case_study_id AS id FROM case_study_media WHERE media_id = ?").bind(mediaId),
    env.DB.prepare("SELECT 'social sharing image' AS w, owner_id AS id FROM seo_metadata WHERE og_image_media_id = ?").bind(mediaId),
    env.DB.prepare(
      `SELECT 'published ' || r.entity_type AS w, r.entity_id AS id FROM content_revisions r
       WHERE r.kind = 'publish' AND ${SNAPSHOT_REF} AND ${LIVE_REVISION}`,
    ).bind(...refBinds(mediaId)),
    env.DB.prepare(
      `SELECT DISTINCT 'earlier published version of ' || replace(r.entity_type, '_', ' ') AS w, r.entity_id AS id FROM content_revisions r
       WHERE r.kind = 'publish' AND ${SNAPSHOT_REF} AND NOT ${LIVE_REVISION}`,
    ).bind(...refBinds(mediaId)),
  ]);
  const out: MediaUsage[] = [];
  const LIVE = rows.length - 2; const HIST = rows.length - 1;
  rows.forEach((r, i) => {
    for (const row of r.results as { w: string; id: string }[]) {
      out.push({ where: row.w, id: row.id, live: i === LIVE, ...(i === HIST ? { historical: true } : {}) });
    }
  });
  return out;
}

export function mediaUrl(row: { id: string; r2_key: string | null; legacy_path: string | null }): string {
  return row.r2_key ? `/api/admin/media/${row.id}/file` : `/${row.legacy_path}`;
}

export async function digest(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function readUpload(request: Request): Promise<{ file: File; alt: string; description: string | null; form: FormData }> {
  const type = request.headers.get('Content-Type') ?? '';
  if (!/^multipart\/form-data;/i.test(type)) throw new HttpError(415, 'unsupported_media_type', 'Expected multipart/form-data.');
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) throw new HttpError(413, 'payload_too_large', 'Files may be at most 5 MB.');
  let form: FormData;
  try { form = await request.formData(); } catch { throw new HttpError(400, 'invalid_form', 'Could not read the upload.'); }
  const file = form.get('file');
  if (!(file instanceof File)) throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { file: 'Choose a file.' } });
  if (file.size === 0) throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { file: 'The file is empty.' } });
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, 'payload_too_large', 'Files may be at most 5 MB.');
  const alt = String(form.get('alt_text') ?? '').trim();
  const description = String(form.get('description') ?? '').trim();
  // eslint-disable-next-line no-control-regex
  if (alt.length > 300 || /[\u0000-\u001f]/.test(alt)) throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { alt_text: 'At most 300 characters, single line.' } });
  if (description.length > 1000) throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { description: 'At most 1000 characters.' } });
  return { file, alt, description: description || null, form };
}
