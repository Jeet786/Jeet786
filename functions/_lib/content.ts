import type { AdminIdentity, Env } from './env';
import { HttpError } from './http';
import { newId, nowIso, sha256Hex } from './crypto';
import { auditStmt } from './audit';
import { RESOURCES, SEO_SCHEMA, type ChildDef, type Resource } from './resources';
import { throwIfErrors, validateObject, type Values } from './validate';

/**
 * Content engine: load, validate and save draft documents.
 *
 * A "document" is the full editable state of one publish unit: the row, its
 * child lists, technologies and SEO. Saving replaces the draft atomically
 * (one D1 batch). Publishing (stage 7) snapshots the same document.
 */

type Row = Record<string, unknown>;
export type Doc = Row & { id: string };

export const SYSTEM_COLUMNS = new Set([
  'id', 'status', 'published_revision_id', 'published_at', 'created_at', 'updated_at', 'deleted_at',
]);
const DRAFT_REVISIONS_KEPT = 50;

function cols(schema: Record<string, unknown>): string[] {
  return Object.keys(schema);
}

function notDeleted(res: Resource) {
  return res.softDelete ? ' AND deleted_at IS NULL' : '';
}

function idFilter(res: Resource): { sql: string; binds: string[] } {
  if (res.singletonIds) return { sql: ` AND id IN (${res.singletonIds.map(() => '?').join(',')})`, binds: res.singletonIds };
  if (res.excludeIds) return { sql: ` AND id NOT IN (${res.excludeIds.map(() => '?').join(',')})`, binds: res.excludeIds };
  return { sql: '', binds: [] };
}

function parseJsonColumns(res: Resource, row: Row): Row {
  const out = { ...row };
  for (const [k, f] of Object.entries(res.schema)) {
    if ((f.type === 'stringArray' || f.type === 'json') && typeof out[k] === 'string') {
      try { out[k] = JSON.parse(out[k] as string); } catch { /* leave as stored */ }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

async function loadChildren(env: Env, def: ChildDef, parentId: string | null): Promise<Row[]> {
  const where = def.parentFk ? `WHERE ${def.parentFk} = ?` : '';
  const orderCol = def.table === 'consultation_prices' ? 'country_code' : 'sort_order';
  const stmt = env.DB.prepare(`SELECT * FROM ${def.table} ${where} ORDER BY ${orderCol}`);
  const { results } = await (def.parentFk ? stmt.bind(parentId) : stmt).all<Row>();
  const rows: Row[] = [];
  for (const r of results) {
    const item: Row = {};
    if (def.hasId) item.id = r.id;
    for (const c of cols(def.schema)) item[c] = r[c];
    if (def.child) item[def.child.key] = await loadChildren(env, def.child, r.id as string);
    rows.push(item);
  }
  return rows;
}

export async function loadDocument(env: Env, res: Resource, id: string): Promise<Doc | null> {
  const f = idFilter(res);
  const row = await env.DB.prepare(`SELECT * FROM ${res.table} WHERE id = ?${notDeleted(res)}${f.sql}`)
    .bind(id, ...f.binds)
    .first<Row>();
  if (!row) return null;
  const doc = parseJsonColumns(res, row) as Doc;

  for (const child of res.children) doc[child.key] = await loadChildren(env, child, child.parentFk ? id : null);

  if (res.technologies) {
    const t = res.technologies;
    const orderCol = t.flags ? 'j.page_order, j.card_order' : 'j.sort_order';
    const flagCols = t.flags ? ', j.show_on_card, j.show_on_page, j.card_order, j.page_order' : '';
    const { results } = await env.DB.prepare(
      `SELECT t.name${flagCols} FROM ${t.joinTable} j JOIN technologies t ON t.id = j.technology_id WHERE j.${t.parentFk} = ? ORDER BY ${orderCol}`,
    ).bind(id).all<Row>();
    doc.technologies = t.flags ? results : results.map((r) => r.name);
  }

  if (res.seoOwner) {
    const seo = await env.DB.prepare('SELECT * FROM seo_metadata WHERE owner_type = ? AND owner_id = ?')
      .bind(res.seoOwner, id)
      .first<Row>();
    if (seo) {
      const s: Row = {};
      for (const c of cols(SEO_SCHEMA)) s[c] = c === 'jsonld_json' && typeof seo[c] === 'string' ? JSON.parse(seo[c] as string) : seo[c];
      doc.seo = s;
    } else {
      doc.seo = null;
    }
  }
  return doc;
}

export async function listDocuments(
  env: Env,
  res: Resource,
  opts: { status?: string | null; q?: string | null; limit: number; offset: number; sort?: string | null; dir?: string | null },
) {
  const where: string[] = ['1=1'];
  const binds: unknown[] = [];
  const f = idFilter(res);
  if (f.sql) { where.push(f.sql.replace(/^ AND /, '')); binds.push(...f.binds); }
  if (res.softDelete) where.push('deleted_at IS NULL');
  if (opts.status) {
    if (opts.status === 'pending') {
      where.push("status = 'published' AND (published_at IS NULL OR updated_at > published_at)");
    } else {
      where.push('status = ?');
      binds.push(opts.status);
    }
  }
  if (opts.q) {
    where.push(`(${res.searchColumns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    const pattern = `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    for (let i = 0; i < res.searchColumns.length; i++) binds.push(pattern);
  }
  const whereSql = where.join(' AND ');
  const select = ['id', ...new Set([res.labelColumn, ...res.listColumns])].join(', ');
  const [rows, count] = await env.DB.batch([
    env.DB.prepare(
      `SELECT ${select}, status, updated_at, published_at,
              CASE WHEN status = 'published' AND (published_at IS NULL OR updated_at > published_at) THEN 1 ELSE 0 END AS has_pending_changes
       FROM ${res.table} WHERE ${whereSql} ORDER BY ${sortSql(res, opts.sort, opts.dir)} LIMIT ? OFFSET ?`,
    ).bind(...binds, opts.limit, opts.offset),
    env.DB.prepare(`SELECT count(*) AS n FROM ${res.table} WHERE ${whereSql}`).bind(...binds),
  ]);
  return { items: rows.results as Row[], total: (count.results[0] as { n: number }).n };
}

/** Sorting only by allowlisted column names; anything else falls back to the default order. */
function sortSql(res: Resource, sort?: string | null, dir?: string | null): string {
  const allowed = new Set([...res.listColumns, res.labelColumn, 'status', 'updated_at', 'published_at']);
  if (!sort || !allowed.has(sort)) return res.orderBy;
  return `${sort} ${dir === 'desc' ? 'DESC' : 'ASC'}, id`;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ValidatedDoc {
  row: Values;
  children: Record<string, { values: Values; id: string | null; nested?: { values: Values; id: string | null }[] }[]>;
  technologies: { name: string; show_on_card?: number; show_on_page?: number; card_order?: number; page_order?: number }[] | null;
  seo: Values | null;
  sanitized: Record<string, string[]>;
}

const CHILD_ID = /^[A-Za-z0-9_-]{1,64}$/;

async function validateChildren(
  def: ChildDef, input: unknown, prefix: string, errors: Record<string, string>, sanitized: Record<string, string[]>,
) {
  const out: { values: Values; id: string | null; nested?: { values: Values; id: string | null }[] }[] = [];
  if (input === undefined || input === null) return out;
  if (!Array.isArray(input)) { errors[prefix] = 'Must be a list.'; return out; }
  if (input.length > def.maxItems) { errors[prefix] = `At most ${def.maxItems} items.`; return out; }
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  for (let i = 0; i < input.length; i++) {
    const item = input[i] as Record<string, unknown>;
    const p = `${prefix}[${i}]`;
    const extra = ['id', ...(def.child ? [def.child.key] : [])];
    const r = await validateObject(item, def.schema, { allowExtra: extra, prefix: p });
    Object.assign(errors, r.errors);
    Object.assign(sanitized, r.sanitized);
    let id: string | null = null;
    if (def.hasId && item && typeof item === 'object' && item.id !== undefined && item.id !== null) {
      if (typeof item.id !== 'string' || !CHILD_ID.test(item.id) || seenIds.has(item.id)) errors[`${p}.id`] = 'Invalid or duplicate id.';
      else { id = item.id; seenIds.add(item.id); }
    }
    if (def.uniqueBy && r.values[def.uniqueBy] !== undefined) {
      const key = String(r.values[def.uniqueBy]).toLowerCase();
      if (seen.has(key)) errors[`${p}.${def.uniqueBy}`] = 'Duplicate value in this list.';
      seen.add(key);
    }
    const entry: { values: Values; id: string | null; nested?: { values: Values; id: string | null }[] } = { values: r.values, id };
    if (def.child) entry.nested = await validateChildren(def.child, item?.[def.child.key], `${p}.${def.child.key}`, errors, sanitized);
    out.push(entry);
  }
  return out;
}

export async function validateDocument(env: Env, res: Resource, data: unknown): Promise<ValidatedDoc> {
  const allowExtra = [...res.children.map((c) => c.key), ...(res.technologies ? ['technologies'] : []), ...(res.seoOwner ? ['seo'] : [])];
  // Read-only keys a client may echo back from GET are ignored.
  const ignored = ['id', 'status', 'published_revision_id', 'published_at', 'created_at', 'updated_at', 'deleted_at'];
  const input = (data && typeof data === 'object' && !Array.isArray(data)) ? { ...(data as Row) } : data;
  if (input && typeof input === 'object') for (const k of ignored) delete (input as Row)[k];

  const base = await validateObject(input, res.schema, { allowExtra });
  const errors = { ...base.errors };
  const sanitized = { ...base.sanitized };
  const obj = (input ?? {}) as Row;

  const children: ValidatedDoc['children'] = {};
  for (const def of res.children) children[def.key] = await validateChildren(def, obj[def.key], def.key, errors, sanitized);

  let technologies: ValidatedDoc['technologies'] = null;
  if (res.technologies) {
    const t = res.technologies;
    const raw = obj.technologies ?? [];
    technologies = [];
    if (!Array.isArray(raw) || raw.length > t.maxItems) {
      errors.technologies = `Must be a list of at most ${t.maxItems} items.`;
    } else {
      const seen = new Set<string>();
      raw.forEach((it, i) => {
        const name = t.flags ? (it as Row)?.name : it;
        if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\u0000-\u001f]/.test(name)) {
          errors[`technologies[${i}]`] = 'Each technology needs a name up to 80 characters.';
          return;
        }
        const key = name.trim().toLowerCase();
        if (seen.has(key)) { errors[`technologies[${i}]`] = 'Duplicate technology.'; return; }
        seen.add(key);
        if (t.flags) {
          const r = it as Row;
          const flag = (v: unknown, d: number) => (v === undefined ? d : v === true || v === 1 ? 1 : 0);
          const ord = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1000 ? (v as number) : i);
          technologies!.push({ name: name.trim(), show_on_card: flag(r.show_on_card, 1), show_on_page: flag(r.show_on_page, 1), card_order: ord(r.card_order), page_order: ord(r.page_order) });
        } else {
          technologies!.push({ name: name.trim() });
        }
      });
    }
  }

  let seo: Values | null = null;
  if (res.seoOwner && obj.seo !== undefined && obj.seo !== null) {
    const r = await validateObject(obj.seo, SEO_SCHEMA, { prefix: 'seo' });
    Object.assign(errors, r.errors);
    seo = r.values;
    const origin = (env.SITE_ORIGIN ?? '').replace(/\/+$/, '');
    if (origin && typeof seo.canonical_url === 'string' && !seo.canonical_url.startsWith(`${origin}/`) && seo.canonical_url !== origin) {
      errors['seo.canonical_url'] = `Canonical URL must be on ${origin}.`;
    }
  }

  // Cross-field rules
  if (res.type === 'experience') {
    const v = base.values;
    if (v.is_current === 1 && v.end_date) errors.end_date = 'Leave the end date empty for a current role.';
    if (v.end_date && v.start_date && String(v.end_date) < String(v.start_date)) errors.end_date = 'End date is before the start date.';
  }
  if (res.type === 'certifications') {
    const v = base.values;
    if (v.expiry_date && v.issue_date && String(v.expiry_date) < String(v.issue_date)) errors.expiry_date = 'Expiry is before the issue date.';
  }

  throwIfErrors(errors);
  await checkRefs(env, res, base.values, children);
  if (seo?.og_image_media_id) await assertExists(env, 'media', String(seo.og_image_media_id), 'seo.og_image_media_id');
  return { row: base.values, children, technologies, seo, sanitized };
}

async function assertExists(env: Env, table: 'media' | 'case_studies', id: string, field: string) {
  const extra = table === 'media' || table === 'case_studies' ? ' AND deleted_at IS NULL' : '';
  const hit = await env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ?${extra}`).bind(id).first();
  if (!hit) throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: { [field]: 'Referenced item does not exist.' } });
}

async function checkRefs(env: Env, res: Resource, row: Values, children: ValidatedDoc['children']) {
  for (const [field, table] of Object.entries(res.refs ?? {})) {
    if (row[field]) await assertExists(env, table, String(row[field]), field);
  }
  for (const def of res.children) {
    for (const [field, table] of Object.entries(def.refs ?? {})) {
      for (const [i, c] of (children[def.key] ?? []).entries()) {
        if (c.values[field]) await assertExists(env, table, String(c.values[field]), `${def.key}[${i}].${field}`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function childStatements(env: Env, def: ChildDef, parentId: string | null, items: ValidatedDoc['children'][string]): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  // Delete existing (nested first, then this level).
  if (def.child) {
    const sub = def.parentFk ? `SELECT id FROM ${def.table} WHERE ${def.parentFk} = ?` : `SELECT id FROM ${def.table}`;
    const del = env.DB.prepare(`DELETE FROM ${def.child.table} WHERE ${def.child.parentFk} IN (${sub})`);
    stmts.push(def.parentFk ? del.bind(parentId) : del);
  }
  const del = env.DB.prepare(`DELETE FROM ${def.table}${def.parentFk ? ` WHERE ${def.parentFk} = ?` : ''}`);
  stmts.push(def.parentFk ? del.bind(parentId) : del);

  const fieldCols = cols(def.schema);
  const hasSort = def.table !== 'consultation_prices';
  items.forEach((item, idx) => {
    const id = def.hasId ? (item.id ?? newId()) : null;
    const columns = [...(def.hasId ? ['id'] : []), ...(def.parentFk ? [def.parentFk] : []), ...fieldCols, ...(hasSort ? ['sort_order'] : [])];
    const values = [...(def.hasId ? [id] : []), ...(def.parentFk ? [parentId] : []), ...fieldCols.map((c) => item.values[c] ?? null), ...(hasSort ? [idx] : [])];
    stmts.push(env.DB.prepare(`INSERT INTO ${def.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).bind(...values));
    if (def.child && item.nested) {
      const c = def.child;
      const cCols = cols(c.schema);
      item.nested.forEach((n, j) => {
        const columns2 = ['id', c.parentFk as string, ...cCols, 'sort_order'];
        stmts.push(env.DB.prepare(`INSERT INTO ${c.table} (${columns2.join(', ')}) VALUES (${columns2.map(() => '?').join(', ')})`)
          .bind(n.id ?? newId(), id, ...cCols.map((k) => n.values[k] ?? null), j));
      });
    }
  });
  return stmts;
}

function technologyStatements(env: Env, res: Resource, id: string, techs: NonNullable<ValidatedDoc['technologies']>): D1PreparedStatement[] {
  const t = res.technologies!;
  const stmts: D1PreparedStatement[] = [env.DB.prepare(`DELETE FROM ${t.joinTable} WHERE ${t.parentFk} = ?`).bind(id)];
  techs.forEach((tech, i) => {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO technologies (id, name) VALUES (?, ?)').bind(newId(), tech.name));
    if (t.flags) {
      stmts.push(env.DB.prepare(
        `INSERT INTO ${t.joinTable} (${t.parentFk}, technology_id, show_on_card, show_on_page, card_order, page_order)
         SELECT ?, id, ?, ?, ?, ? FROM technologies WHERE name = ? COLLATE NOCASE`,
      ).bind(id, tech.show_on_card ?? 1, tech.show_on_page ?? 1, tech.card_order ?? i, tech.page_order ?? i, tech.name));
    } else {
      stmts.push(env.DB.prepare(
        `INSERT INTO ${t.joinTable} (${t.parentFk}, technology_id, sort_order) SELECT ?, id, ? FROM technologies WHERE name = ? COLLATE NOCASE`,
      ).bind(id, i, tech.name));
    }
  });
  return stmts;
}

function seoStatement(env: Env, owner: string, id: string, seo: Values): D1PreparedStatement {
  const c = cols(SEO_SCHEMA);
  return env.DB.prepare(
    `INSERT INTO seo_metadata (id, owner_type, owner_id, ${c.join(', ')}, updated_at)
     VALUES (?, ?, ?, ${c.map(() => '?').join(', ')}, ?)
     ON CONFLICT (owner_type, owner_id) DO UPDATE SET ${c.map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = excluded.updated_at`,
  ).bind(newId(), owner, id, ...c.map((k) => seo[k] ?? null), nowIso());
}

export async function writeDraftRevision(env: Env, res: Resource, id: string, actor: string) {
  const doc = await loadDocument(env, res, id);
  if (!doc) return;
  const snapshot = JSON.stringify(doc);
  const hash = await sha256Hex(snapshot);
  const last = await env.DB.prepare(
    'SELECT content_hash, (SELECT coalesce(max(revision_number), 0) FROM content_revisions WHERE entity_type = ?1 AND entity_id = ?2) AS n FROM content_revisions WHERE entity_type = ?1 AND entity_id = ?2 ORDER BY revision_number DESC LIMIT 1',
  ).bind(res.entityType, id).first<{ content_hash: string; n: number }>();
  if (last && last.content_hash === hash) return; // nothing changed
  const next = (last?.n ?? 0) + 1;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO content_revisions (id, entity_type, entity_id, revision_number, kind, snapshot_json, content_hash, created_by) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?)",
    ).bind(newId(), res.entityType, id, next, snapshot, hash, actor),
    // Keep the newest N draft checkpoints; publish snapshots are never pruned.
    env.DB.prepare(
      `DELETE FROM content_revisions WHERE entity_type = ? AND entity_id = ? AND kind = 'draft' AND id NOT IN (
         SELECT id FROM content_revisions WHERE entity_type = ? AND entity_id = ? AND kind = 'draft' ORDER BY revision_number DESC LIMIT ?)
       AND id NOT IN (SELECT published_revision_id FROM ${res.table} WHERE published_revision_id IS NOT NULL)`,
    ).bind(res.entityType, id, res.entityType, id, DRAFT_REVISIONS_KEPT),
  ]);
}

export async function assertSlugFree(env: Env, res: Resource, slug: unknown, selfId: string | null) {
  if (!('slug' in res.schema) || typeof slug !== 'string') return;
  const hit = await env.DB.prepare(`SELECT id FROM ${res.table} WHERE slug = ? AND id IS NOT ?`).bind(slug, selfId).first();
  if (hit) throw new HttpError(409, 'slug_taken', 'Another item already uses this URL slug.', { fields: { slug: 'Already in use.' } });
}

export interface SaveOptions {
  expectedUpdatedAt?: string | null;
  confirmations?: Record<string, unknown>;
  ipHash?: string;
}

/**
 * Statements that replace an item's children, technologies and SEO with a
 * validated document. With replaceSeo, a document without SEO removes the SEO
 * row too (used by rollback, so the restored state is complete).
 */
export function documentStatements(env: Env, res: Resource, id: string, v: ValidatedDoc, replaceSeo = false): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  for (const def of res.children) stmts.push(...childStatements(env, def, def.parentFk ? id : null, v.children[def.key]));
  if (res.technologies && v.technologies) stmts.push(...technologyStatements(env, res, id, v.technologies));
  if (res.seoOwner && v.seo) stmts.push(seoStatement(env, res.seoOwner, id, v.seo));
  else if (res.seoOwner && replaceSeo) stmts.push(env.DB.prepare('DELETE FROM seo_metadata WHERE owner_type = ? AND owner_id = ?').bind(res.seoOwner, id));
  return stmts;
}

/** Status columns of one item (respecting singleton and soft-delete rules). */
export async function itemMeta(env: Env, res: Resource, id: string) {
  const f = idFilter(res);
  return env.DB.prepare(`SELECT id, status, updated_at, published_revision_id, published_at FROM ${res.table} WHERE id = ?${notDeleted(res)}${f.sql}`)
    .bind(id, ...f.binds)
    .first<{ id: string; status: string; updated_at: string; published_revision_id: string | null; published_at: string | null }>();
}

/** Replace the draft of an existing item. Never touches published snapshots. */
export async function saveDraft(env: Env, res: Resource, id: string, data: unknown, admin: AdminIdentity, opts: SaveOptions) {
  const f = idFilter(res);
  const current = await env.DB.prepare(`SELECT id, updated_at, status FROM ${res.table} WHERE id = ?${notDeleted(res)}${f.sql}`)
    .bind(id, ...f.binds)
    .first<{ id: string; updated_at: string; status: string }>();
  if (!current) throw new HttpError(404, 'not_found', 'Item not found.');
  if (!opts.expectedUpdatedAt) {
    throw new HttpError(428, 'precondition_required', 'expected_updated_at is required to avoid overwriting newer edits.');
  }
  if (opts.expectedUpdatedAt !== current.updated_at) {
    throw new HttpError(409, 'edit_conflict', 'This item was changed elsewhere. Reload it before saving.', { updated_at: current.updated_at });
  }

  const v = await validateDocument(env, res, data);
  guardHomepageNoindex(res, v, opts.confirmations);
  await assertSlugFree(env, res, v.row.slug, id);

  const now = nowIso();
  const rowCols = cols(res.schema);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`UPDATE ${res.table} SET ${rowCols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND updated_at = ?`)
      .bind(...rowCols.map((c) => v.row[c] ?? null), now, id, current.updated_at),
  ];
  stmts.push(...documentStatements(env, res, id, v));
  stmts.push(auditStmt(env, admin.email, 'update', res.entityType, id, { sanitized: Object.keys(v.sanitized) }, opts.ipHash));

  await env.DB.batch(stmts);
  await writeDraftRevision(env, res, id, admin.email);
  return { doc: await loadDocument(env, res, id), sanitized: v.sanitized };
}

export async function createDraft(env: Env, res: Resource, data: unknown, admin: AdminIdentity, opts: SaveOptions) {
  if (res.singletonIds) throw new HttpError(405, 'method_not_allowed', 'This content type cannot be created.');
  const v = await validateDocument(env, res, data);
  await assertSlugFree(env, res, v.row.slug, null);

  const id = newId();
  const now = nowIso();
  const rowCols = cols(res.schema);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO ${res.table} (id, ${rowCols.join(', ')}, status, created_at, updated_at) VALUES (?, ${rowCols.map(() => '?').join(', ')}, 'draft', ?, ?)`,
    ).bind(id, ...rowCols.map((c) => v.row[c] ?? null), now, now),
  ];
  for (const def of res.children) stmts.push(...childStatements(env, def, def.parentFk ? id : null, v.children[def.key]));
  if (res.technologies && v.technologies) stmts.push(...technologyStatements(env, res, id, v.technologies));
  if (res.seoOwner && v.seo) stmts.push(seoStatement(env, res.seoOwner, id, v.seo));
  stmts.push(auditStmt(env, admin.email, 'create', res.entityType, id, undefined, opts.ipHash));

  await env.DB.batch(stmts);
  await writeDraftRevision(env, res, id, admin.email);
  return { doc: await loadDocument(env, res, id), sanitized: v.sanitized };
}

/** Soft delete. Published items must be unpublished first so nothing disappears from the live site by accident. */
export async function deleteDraft(env: Env, res: Resource, id: string, admin: AdminIdentity, ipHash?: string) {
  if (!res.softDelete) throw new HttpError(405, 'method_not_allowed', 'This content type cannot be deleted.');
  const row = await env.DB.prepare(`SELECT status FROM ${res.table} WHERE id = ? AND deleted_at IS NULL`).bind(id).first<{ status: string }>();
  if (!row) throw new HttpError(404, 'not_found', 'Item not found.');
  if (row.status === 'published') throw new HttpError(409, 'unpublish_first', 'Unpublish this item before deleting it.');
  await env.DB.batch([
    env.DB.prepare(`UPDATE ${res.table} SET deleted_at = ?, updated_at = ? WHERE id = ?`).bind(nowIso(), nowIso(), id),
    auditStmt(env, admin.email, 'delete', res.entityType, id, undefined, ipHash),
  ]);
}

export const HOME_NOINDEX_CONFIRMATION = 'NOINDEX HOMEPAGE';

/** The homepage may only be set to noindex with an explicit typed confirmation. */
export function guardHomepageNoindex(res: Resource, v: ValidatedDoc, confirmations: Record<string, unknown> = {}) {
  if (res.seoOwner !== 'home' || !v.seo) return;
  if (v.seo.robots_index === 0 && confirmations.home_noindex !== HOME_NOINDEX_CONFIRMATION) {
    throw new HttpError(422, 'confirmation_required',
      'Setting the homepage to noindex removes the whole site from search results. Type the confirmation phrase to continue.',
      { confirmation: 'home_noindex', phrase: HOME_NOINDEX_CONFIRMATION });
  }
}

export { RESOURCES };
