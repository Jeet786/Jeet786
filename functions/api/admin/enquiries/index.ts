import type { Env, RequestData } from '../../../_lib/env';
import { HttpError, json } from '../../../_lib/http';
import { likePattern, parsePaging } from '../../../_lib/validate';

/** GET /api/admin/enquiries?status=new|read|archived|spam&q=&page=&limit= */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env }) => {
  const url = new URL(request.url);
  const { limit, page, offset } = parsePaging(url);
  const status = url.searchParams.get('status');
  const where: string[] = [];
  const binds: unknown[] = [];
  if (status === 'spam') where.push('is_spam = 1');
  else {
    where.push('is_spam = 0');
    if (status) {
      if (!['new', 'read', 'archived'].includes(status)) throw new HttpError(422, 'validation_failed', 'Unknown status filter.');
      where.push('status = ?');
      binds.push(status);
    }
  }
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q) {
    where.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR subject LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\')");
    const p = likePattern(q);
    binds.push(p, p, p, p);
  }
  const w = where.join(' AND ');
  const [rows, count] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, name, email, subject, substr(message, 1, 160) AS preview, status, is_spam, created_at, read_at, archived_at
       FROM enquiries WHERE ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ).bind(...binds, limit, offset),
    env.DB.prepare(`SELECT count(*) AS n FROM enquiries WHERE ${w}`).bind(...binds),
  ]);
  return json({ items: rows.results, total: (count.results[0] as { n: number }).n, page, limit });
};
