import type { Env, RequestData } from '../../_lib/env';
import { HttpError, json, readJson } from '../../_lib/http';
import { auditStmt } from '../../_lib/audit';
import { loadSettings } from '../../_lib/render/data';

/**
 * The public site's render mode.
 *   static: the original HTML files are served exactly as before (default).
 *   cms:    pages are rendered from published content.
 * Switching is owner-only, needs explicit confirmation and is audited.
 * Switching back to static is the whole-site rollback.
 */
const REQUIRED: { table: string; id: string; label: string; type: string }[] = [
  { table: 'profile', id: 'profile', label: 'Profile and hero', type: 'profile' },
  ...['about', 'work', 'products', 'experience', 'consultation', 'contact'].map((id) => ({
    table: 'page_sections', id, label: `Section: ${id}`, type: 'sections',
  })),
  { table: 'page_sections', id: 'skills', label: 'Skills', type: 'skills' },
];

const COUNTED: { type: string; table: string; where?: string }[] = [
  { type: 'experience', table: 'experience' },
  { type: 'projects', table: 'projects', where: 'deleted_at IS NULL' },
  { type: 'case-studies', table: 'case_studies' },
  { type: 'consultation', table: 'consultation_services' },
];

async function readiness(env: Env) {
  const stmts = REQUIRED.map((r) => env.DB.prepare(`SELECT status, published_revision_id AS rev FROM ${r.table} WHERE id = ?`).bind(r.id));
  const res = await env.DB.batch<{ status: string; rev: string | null }>(stmts);
  return REQUIRED.map((r, i) => {
    const row = res[i].results[0];
    return { type: r.type, id: r.id, label: r.label, exists: !!row, published: !!row && row.status === 'published' && !!row.rev };
  });
}

async function counts(env: Env) {
  const res = await env.DB.batch<{ status: string; n: number }>(COUNTED.map((c) =>
    env.DB.prepare(`SELECT status, COUNT(*) AS n FROM ${c.table} ${c.where ? `WHERE ${c.where}` : ''} GROUP BY status`)));
  return Object.fromEntries(COUNTED.map((c, i) => {
    const by: Record<string, number> = { draft: 0, published: 0, unpublished: 0 };
    for (const r of res[i].results) by[r.status] = r.n;
    return [c.type, by];
  }));
}

async function state(env: Env) {
  const [settings, checks, byType] = await Promise.all([loadSettings(env), readiness(env), counts(env)]);
  return {
    render_mode: settings.renderMode,
    publish_version: settings.publishVersion,
    published_at: settings.publishedAt,
    ready: checks.every((c) => c.published),
    checks,
    counts: byType,
  };
}

export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env }) => json(await state(env));

export const onRequestPost: PagesFunction<Env, string, RequestData> = async ({ request, env, data }) => {
  const admin = data.admin!;
  if (admin.role !== 'owner') throw new HttpError(403, 'forbidden', 'Only the site owner can change how the public site is served.');
  const body = await readJson<{ render_mode?: unknown; confirm?: unknown }>(request, 4 * 1024);
  const mode = body?.render_mode;
  if (mode !== 'static' && mode !== 'cms') throw new HttpError(400, 'validation_failed', 'render_mode must be "static" or "cms".', { render_mode: 'Choose static or cms.' });
  if (body?.confirm !== true) throw new HttpError(400, 'confirmation_required', 'Confirm the change to the public site.');

  const current = await state(env);
  if (current.render_mode === mode) return json(current);
  if (mode === 'cms' && !current.ready) {
    throw new HttpError(409, 'not_ready', 'Publish these items before the public site can be served from the CMS.',
      { items: current.checks.filter((c) => !c.published).map((c) => ({ type: c.type, id: c.id, label: c.label })) });
  }
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO site_settings (key, value_json, updated_at) VALUES ('public.render_mode', ?, ?)
      ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`).bind(JSON.stringify(mode), now),
    env.DB.prepare(`INSERT INTO site_settings (key, value_json, updated_at) VALUES ('publish_version', '1', ?)
      ON CONFLICT (key) DO UPDATE SET value_json = CAST(CAST(value_json AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at`).bind(now),
    auditStmt(env, admin.email, 'site.render_mode', 'site', 'public', { from: current.render_mode, to: mode }, data.ipHash as string),
  ]);
  return json(await state(env));
};
