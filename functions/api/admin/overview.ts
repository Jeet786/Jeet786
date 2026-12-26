import type { Env, RequestData } from '../../_lib/env';
import { json } from '../../_lib/http';

/**
 * Dashboard figures. Only data the CMS actually holds: no visitor or traffic
 * metrics (the site has no analytics).
 */
const COUNTED: { key: string; table: string; softDelete: boolean; where?: string }[] = [
  { key: 'projects', table: 'projects', softDelete: true },
  { key: 'case_studies', table: 'case_studies', softDelete: true },
  { key: 'experience', table: 'experience', softDelete: true },
  { key: 'consultation', table: 'consultation_services', softDelete: true },
  { key: 'education', table: 'education', softDelete: true },
  { key: 'certifications', table: 'certifications', softDelete: true },
  { key: 'sections', table: 'page_sections', softDelete: false },
  { key: 'profile', table: 'profile', softDelete: false },
];

export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env }) => {
  const stmts = COUNTED.map((c) => env.DB.prepare(
    `SELECT
       count(*) AS total,
       sum(status = 'published') AS published,
       sum(status = 'draft') AS draft,
       sum(status = 'unpublished') AS unpublished,
       sum(status = 'published' AND (published_at IS NULL OR updated_at > published_at)) AS pending
     FROM ${c.table}${c.softDelete ? ' WHERE deleted_at IS NULL' : ''}`,
  ));
  stmts.push(
    env.DB.prepare('SELECT actor_email, action, entity_type, entity_id, created_at FROM audit_log ORDER BY created_at DESC LIMIT 10'),
    env.DB.prepare('SELECT id, name, subject, status, created_at FROM enquiries WHERE is_spam = 0 ORDER BY created_at DESC LIMIT 5'),
    env.DB.prepare("SELECT count(*) AS n FROM enquiries WHERE is_spam = 0 AND status = 'new'"),
  );
  const results = await env.DB.batch(stmts);
  const content: Record<string, unknown> = {};
  COUNTED.forEach((c, i) => {
    const r = results[i].results[0] as Record<string, number | null>;
    content[c.key] = {
      total: r.total ?? 0, published: r.published ?? 0, draft: r.draft ?? 0, unpublished: r.unpublished ?? 0, pending: r.pending ?? 0,
    };
  });
  const n = COUNTED.length;
  return json({
    content,
    recent_edits: results[n].results,
    recent_enquiries: results[n + 1].results,
    unread_enquiries: (results[n + 2].results[0] as { n: number }).n,
  });
};
