import type { Env, RequestData } from '../../_lib/env';
import { json } from '../../_lib/http';
import { parsePaging } from '../../_lib/validate';

/** GET /api/admin/audit?page=&limit=&entity_type=&entity_id= */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env }) => {
  const url = new URL(request.url);
  const { limit, page, offset } = parsePaging(url);
  const where: string[] = ['1=1'];
  const binds: unknown[] = [];
  const et = url.searchParams.get('entity_type');
  const ei = url.searchParams.get('entity_id');
  if (et) { where.push('entity_type = ?'); binds.push(et.slice(0, 40)); }
  if (ei) { where.push('entity_id = ?'); binds.push(ei.slice(0, 64)); }
  const { results } = await env.DB.prepare(
    `SELECT id, actor_email, action, entity_type, entity_id, details_json, created_at FROM audit_log
     WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  ).bind(...binds, limit, offset).all();
  return json({ items: results, page, limit });
};
