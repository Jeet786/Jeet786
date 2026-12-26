import type { Env } from '../env';
import { RESOURCES, type Resource } from '../resources';
import { loadDocument } from '../content';
import { snapshotOf } from '../publish';

type Row = Record<string, unknown>;

export interface MediaRow {
  id: string; r2_key: string | null; legacy_path: string | null; sha256: string; original_filename: string;
  mime_type: string; width: number | null; height: number | null; alt_text: string;
}

/** Everything the public pages are rendered from. Only documents in here are ever shown. */
export interface SiteData {
  profile: Row | null;
  sections: Record<string, Row>;
  skills: Row | null;
  experience: Row[];
  projects: Row[];
  caseStudies: Row[];
  consultation: Row[];
  media: Map<string, MediaRow>;
  siteName: string;
}

export type RenderMode = 'static' | 'cms';
export interface SiteSettings { publishVersion: number; publishedAt: string | null; renderMode: RenderMode; siteName: string }

export async function loadSettings(env: Env): Promise<SiteSettings> {
  const { results } = await env.DB.prepare(
    "SELECT key, value_json, updated_at FROM site_settings WHERE key IN ('publish_version', 'public.render_mode', 'site.name')",
  ).all<{ key: string; value_json: string; updated_at: string }>();
  const get = (k: string) => results.find((r) => r.key === k);
  const parse = (k: string) => { try { return JSON.parse(get(k)?.value_json ?? 'null'); } catch { return null; } };
  return {
    publishVersion: Number(parse('publish_version') ?? 0) || 0,
    publishedAt: get('publish_version')?.updated_at ?? null,
    renderMode: parse('public.render_mode') === 'cms' ? 'cms' : 'static',
    siteName: typeof parse('site.name') === 'string' ? parse('site.name') : 'Jeet Thakur Portfolio',
  };
}

/** Resource type → where its documents go in SiteData. */
const SLOTS: Record<string, (d: SiteData, doc: Row) => void> = {
  profile: (d, doc) => { d.profile = doc; },
  sections: (d, doc) => { d.sections[String(doc.id)] = doc; },
  skills: (d, doc) => { d.skills = doc; },
  experience: (d, doc) => { d.experience = [...d.experience.filter((x) => x.id !== doc.id), doc]; },
  projects: (d, doc) => { d.projects = [...d.projects.filter((x) => x.id !== doc.id), doc]; },
  'case-studies': (d, doc) => { d.caseStudies = [...d.caseStudies.filter((x) => x.id !== doc.id), doc]; },
  consultation: (d, doc) => { d.consultation = [...d.consultation.filter((x) => x.id !== doc.id), doc]; },
};
const ENTITY_TO_TYPE: Record<string, string> = {
  profile: 'profile', section: 'sections', skills: 'skills', experience: 'experience',
  project: 'projects', case_study: 'case-studies', consultation: 'consultation',
};
export const PUBLIC_TYPES = Object.keys(SLOTS);

function empty(siteName: string): SiteData {
  return { profile: null, sections: {}, skills: null, experience: [], projects: [], caseStudies: [], consultation: [], media: new Map(), siteName };
}

async function loadMedia(env: Env): Promise<Map<string, MediaRow>> {
  const { results } = await env.DB.prepare(
    'SELECT id, r2_key, legacy_path, sha256, original_filename, mime_type, width, height, alt_text FROM media WHERE deleted_at IS NULL',
  ).all<MediaRow>();
  return new Map(results.map((m) => [m.id, m]));
}

function sortAll(d: SiteData): SiteData {
  const byOrder = (label: string) => (a: Row, b: Row) => (Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0)) || String(a[label] ?? '').localeCompare(String(b[label] ?? ''));
  d.experience.sort((a, b) => (Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0)) || String(b.start_date ?? '').localeCompare(String(a.start_date ?? '')));
  d.projects.sort(byOrder('name'));
  d.caseStudies.sort(byOrder('title'));
  d.consultation.sort(byOrder('title'));
  return d;
}

/** The live site: the published snapshot of every published item, nothing else. */
export async function loadPublished(env: Env, siteName: string): Promise<SiteData> {
  const live = (table: string, soft: boolean) => `id IN (SELECT published_revision_id FROM ${table} WHERE status = 'published'${soft ? ' AND deleted_at IS NULL' : ''})`;
  const [revs, media] = await Promise.all([
    env.DB.prepare(
      `SELECT entity_type, snapshot_json FROM content_revisions WHERE kind = 'publish' AND (
         ${live('profile', false)} OR ${live('page_sections', false)} OR ${live('experience', true)}
         OR ${live('projects', true)} OR ${live('case_studies', true)} OR ${live('consultation_services', true)})`,
    ).all<{ entity_type: string; snapshot_json: string }>(),
    loadMedia(env),
  ]);
  const d = empty(siteName);
  d.media = media;
  for (const r of revs.results) {
    const type = ENTITY_TO_TYPE[r.entity_type];
    if (!type) continue;
    SLOTS[type](d, JSON.parse(r.snapshot_json) as Row);
  }
  return sortAll(d);
}

async function idsOf(env: Env, res: Resource): Promise<string[]> {
  const where = ["status != 'unpublished'"];
  const binds: string[] = [];
  if (res.softDelete) where.push('deleted_at IS NULL');
  if (res.singletonIds) { where.push(`id IN (${res.singletonIds.map(() => '?').join(',')})`); binds.push(...res.singletonIds); }
  if (res.excludeIds) { where.push(`id NOT IN (${res.excludeIds.map(() => '?').join(',')})`); binds.push(...res.excludeIds); }
  const { results } = await env.DB.prepare(`SELECT id FROM ${res.table} WHERE ${where.join(' AND ')}`).bind(...binds).all<{ id: string }>();
  return results.map((r) => r.id);
}

/**
 * Private previews only (admin).
 *  - 'drafts': every current draft (items taken off the site are left out).
 *  - 'item':   the live site with one item's current draft in place.
 */
export async function loadPreview(env: Env, siteName: string, mode: 'drafts' | 'published' | 'item', item?: { type: string; id: string }): Promise<SiteData> {
  if (mode === 'published') return loadPublished(env, siteName);
  if (mode === 'item' && item && SLOTS[item.type]) {
    const d = await loadPublished(env, siteName);
    const doc = await loadDocument(env, RESOURCES[item.type], item.id);
    if (doc) SLOTS[item.type](d, snapshotOf(doc));
    return sortAll(d);
  }
  const d = empty(siteName);
  d.media = await loadMedia(env);
  for (const type of PUBLIC_TYPES) {
    const res = RESOURCES[type];
    for (const id of await idsOf(env, res)) {
      const doc = await loadDocument(env, res, id);
      if (doc) SLOTS[type](d, snapshotOf(doc));
    }
  }
  return sortAll(d);
}
