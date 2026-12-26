import type { AdminIdentity, Env } from './env';
import { HttpError } from './http';
import { auditStmt } from './audit';
import { newId, nowIso, sha256Hex } from './crypto';
import type { Resource } from './resources';
import {
  assertSlugFree, documentStatements, guardHomepageNoindex, HOME_NOINDEX_CONFIRMATION, itemMeta, loadDocument,
  validateDocument, writeDraftRevision, type Doc, type ValidatedDoc,
} from './content';

/**
 * Publishing engine (Stage 7).
 *
 *  - A publish unit is ONE document (row + children + technologies + SEO).
 *    Publishing snapshots exactly that document; nothing else is touched, so
 *    unrelated drafts can never be published by accident.
 *  - Snapshots in content_revisions (kind 'publish') are immutable. The public
 *    site (Stage 8) reads only the snapshot that published_revision_id points
 *    to, and only while status = 'published'.
 *  - Rollback copies an earlier publish snapshot into a NEW publish revision
 *    and restores the editable draft to the same complete state.
 *  - Every write is one D1 batch (a transaction). Publish and rollback insert
 *    the new revision only if the item is still at the expected version, and
 *    the next statement points published_revision_id at it: if the guard did
 *    not match, that reference violates the foreign key and the whole batch
 *    rolls back. A stale publish can therefore never land half-way.
 */

type Row = Record<string, unknown>;

export interface Change { path: string; before: unknown; after: unknown; truncated?: boolean; lines?: LineOp[] | null }
export interface LineOp { op: ' ' | '+' | '-' | '…'; text: string }
export interface Blocker { code: string; message: string; fields?: Record<string, string>; items?: { type: string; id: string; label: string }[] }
export interface Requirement { type: 'price_change' | 'home_noindex'; message: string; phrase?: string; changes?: Change[] }

const SNAPSHOT_SKIP = new Set(['status', 'published_revision_id', 'published_at', 'created_at', 'updated_at', 'deleted_at', 'has_pending_changes']);

/** The publishable content of a document: everything except status bookkeeping. */
export function snapshotOf(doc: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(doc)) if (!SNAPSHOT_SKIP.has(k)) out[k] = v;
  return out;
}

async function hashOf(snapshot: Row) {
  const json = JSON.stringify(snapshot);
  return { json, hash: await sha256Hex(json) };
}

interface RevisionRow { id: string; revision_number: number; kind: string; snapshot_json: string; content_hash: string; note: string | null; created_by: string; created_at: string }

async function revision(env: Env, res: Resource, id: string, revId: string | null): Promise<RevisionRow | null> {
  if (!revId) return null;
  return env.DB.prepare('SELECT * FROM content_revisions WHERE id = ? AND entity_type = ? AND entity_id = ?').bind(revId, res.entityType, id).first<RevisionRow>();
}

function requireOwner(admin: AdminIdentity) {
  if (admin.role !== 'owner') throw new HttpError(403, 'forbidden', 'Only the site owner can publish, unpublish or roll back content.');
}

function label(res: Resource, doc: Row | null) {
  const v = doc?.[res.labelColumn];
  return typeof v === 'string' && v ? v : String(doc?.id ?? '');
}

// ---------------------------------------------------------------------------
// Differences
// ---------------------------------------------------------------------------

function flatten(v: unknown, path: string, out: Map<string, unknown>, items?: Map<string, unknown>) {
  if (Array.isArray(v)) {
    if (v.length === 0 || v.every((x) => x === null || typeof x !== 'object')) { out.set(path, v); return; }
    v.forEach((x, i) => {
      const o = x as Row;
      const key = typeof o?.country_code === 'string' ? o.country_code
        : (o && !('id' in o) && typeof o.name === 'string') ? o.name
          : typeof o?.id === 'string' && !/^[0-9A-Z]{26}$/.test(o.id) ? o.id : String(i);
      items?.set(`${path}[${key}]`, x);
      flatten(x, `${path}[${key}]`, out, items);
    });
    return;
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v as Row);
    if (!entries.length) { out.set(path, v); return; }
    for (const [k, x] of entries) flatten(x, path ? `${path}.${k}` : k, out, items);
    return;
  }
  out.set(path, v ?? null);
}

const LONG = 300;
export function diff(before: Row | null, after: Row | null): Change[] {
  const a = new Map<string, unknown>(); const b = new Map<string, unknown>();
  const ai = new Map<string, unknown>(); const bi = new Map<string, unknown>();
  if (before) flatten(before, '', a, ai);
  if (after) flatten(after, '', b, bi);
  const out: Change[] = [];
  // A list entry that was added or removed is reported once, as a whole.
  const whole = [...new Set([...ai.keys(), ...bi.keys()])].filter((k) => ai.has(k) !== bi.has(k));
  const inWhole = (p: string) => whole.some((w) => p !== w && (p.startsWith(`${w}.`) || p.startsWith(`${w}[`)));
  for (const w of whole) if (!inWhole(w)) out.push({ path: w, before: ai.get(w) ?? null, after: bi.get(w) ?? null });
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    if (whole.includes(path) || inWhole(path)) continue;
    const x = a.has(path) ? a.get(path) : undefined; const y = b.has(path) ? b.get(path) : undefined;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    const c: Change = { path, before: x ?? null, after: y ?? null };
    if ((typeof x === 'string' && x.length > LONG) || (typeof y === 'string' && y.length > LONG)) {
      c.lines = lineDiff(typeof x === 'string' ? x : '', typeof y === 'string' ? y : '');
      c.before = typeof x === 'string' ? x.slice(0, LONG) : x ?? null;
      c.after = typeof y === 'string' ? y.slice(0, LONG) : y ?? null;
      c.truncated = true;
    }
    out.push(c);
  }
  return out;
}

/** Line diff (LCS) with 2 lines of context; null if the texts are too large to compare. */
export function lineDiff(a: string, b: string): LineOp[] | null {
  const A = a.split('\n'); const B = b.split('\n');
  if (A.length * B.length > 4_000_000) return null;
  const n = A.length; const m = B.length;
  const L = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i * (m + 1) + j] = A[i] === B[j] ? L[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(L[(i + 1) * (m + 1) + j], L[i * (m + 1) + j + 1]);
  }
  const ops: LineOp[] = [];
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { ops.push({ op: ' ', text: A[i] }); i++; j++; }
    else if (L[(i + 1) * (m + 1) + j] >= L[i * (m + 1) + j + 1]) ops.push({ op: '-', text: A[i++] });
    else ops.push({ op: '+', text: B[j++] });
  }
  while (i < n) ops.push({ op: '-', text: A[i++] });
  while (j < m) ops.push({ op: '+', text: B[j++] });
  // Keep changed lines with 2 lines of context; collapse the rest.
  const keep = ops.map((o, k) => o.op !== ' ' || ops.slice(Math.max(0, k - 2), k + 3).some((x) => x.op !== ' '));
  const out: LineOp[] = [];
  ops.forEach((o, k) => {
    if (keep[k]) out.push({ op: o.op, text: o.text.length > 400 ? `${o.text.slice(0, 400)}…` : o.text });
    else if (out.at(-1)?.op !== '…') out.push({ op: '…', text: '' });
  });
  return out.slice(0, 600);
}

// ---------------------------------------------------------------------------
// Checks shared by preview, publish and rollback
// ---------------------------------------------------------------------------

/** Published content must not link to unpublished content (e.g. a project card linking to a draft case study). */
async function dependencyBlockers(env: Env, res: Resource, snapshot: Row): Promise<Blocker[]> {
  const out: Blocker[] = [];
  if (res.type === 'projects' && typeof snapshot.case_study_id === 'string') {
    const cs = await env.DB.prepare('SELECT id, title, status FROM case_studies WHERE id = ? AND deleted_at IS NULL').bind(snapshot.case_study_id).first<{ id: string; title: string; status: string }>();
    if (!cs || cs.status !== 'published') {
      out.push({ code: 'dependency_unpublished', message: 'This card links to a case study that is not published. Publish the case study first.',
        items: [{ type: 'case-studies', id: String(snapshot.case_study_id), label: cs?.title ?? 'missing case study' }] });
    }
  }
  return out;
}

function priceView(s: Row | null): Row | null {
  if (!s) return null;
  return { base_currency: s.base_currency, base_currency_symbol: s.base_currency_symbol, base_price: s.base_price, prices: s.prices };
}

/** What the visitor would see change, and which explicit confirmations that needs. */
function requirements(res: Resource, next: Row, live: Row | null): Requirement[] {
  const out: Requirement[] = [];
  if (res.type === 'consultation') {
    const changes = diff(priceView(live), priceView(next));
    if (changes.length) {
      out.push({ type: 'price_change', changes,
        message: live ? `This changes ${changes.length} price value(s) on the live site.` : 'This publishes the consultation prices for the first time.' });
    }
  }
  const seo = next.seo as Row | null | undefined;
  if (res.seoOwner === 'home' && seo && seo.robots_index === 0) {
    out.push({ type: 'home_noindex', phrase: HOME_NOINDEX_CONFIRMATION,
      message: 'The homepage is set to noindex. Publishing removes the whole site from search results.' });
  }
  return out;
}

function assertRequirements(reqs: Requirement[], confirmations: Record<string, unknown>) {
  for (const r of reqs) {
    if (r.type === 'price_change' && confirmations.price_change !== true) {
      throw new HttpError(422, 'confirmation_required', 'Price changes must be confirmed before they go live.', { confirmation: 'price_change', changes: r.changes });
    }
    if (r.type === 'home_noindex' && confirmations.home_noindex !== HOME_NOINDEX_CONFIRMATION) {
      throw new HttpError(422, 'confirmation_required', r.message, { confirmation: 'home_noindex', phrase: HOME_NOINDEX_CONFIRMATION });
    }
  }
}

async function validateSnapshot(env: Env, res: Resource, snapshot: Row, code: string): Promise<ValidatedDoc> {
  try {
    return await validateDocument(env, res, snapshot);
  } catch (e) {
    if (e instanceof HttpError && e.status === 422) {
      throw new HttpError(409, code, code === 'rollback_invalid'
        ? 'This version can no longer be restored as it is (for example, an image it uses was deleted).'
        : 'The draft has invalid fields. Fix them in the editor first.', e.details);
    }
    throw e;
  }
}

function publishVersionStmt(env: Env, now: string, guardRevId?: string) {
  const sql = `INSERT INTO site_settings (key, value_json, updated_at) SELECT 'publish_version', '1', ?
    ${guardRevId ? 'WHERE EXISTS (SELECT 1 FROM content_revisions WHERE id = ?)' : ''}
    ON CONFLICT (key) DO UPDATE SET value_json = CAST(CAST(value_json AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at`;
  return guardRevId ? env.DB.prepare(sql).bind(now, guardRevId) : env.DB.prepare(sql).bind(now);
}

async function runGuarded(env: Env, stmts: D1PreparedStatement[]) {
  try {
    return await env.DB.batch(stmts);
  } catch (e) {
    if (/FOREIGN KEY|UNIQUE/i.test(String((e as Error)?.message))) {
      throw new HttpError(409, 'edit_conflict', 'This item changed while you were publishing. Reload and review it again.');
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export async function publishPreview(env: Env, res: Resource, id: string) {
  const meta = await itemMeta(env, res, id);
  const doc = meta && await loadDocument(env, res, id);
  if (!meta || !doc) throw new HttpError(404, 'not_found', 'Item not found.');
  const draft = snapshotOf(doc);
  const { hash } = await hashOf(draft);
  const liveRev = await revision(env, res, id, meta.published_revision_id);
  const isLive = meta.status === 'published' && liveRev;
  const live = isLive ? JSON.parse(liveRev.snapshot_json) as Row : null;

  const blockers: Blocker[] = [];
  try { await validateDocument(env, res, draft); } catch (e) {
    if (e instanceof HttpError && e.status === 422) blockers.push({ code: 'validation_failed', message: 'The draft has invalid fields. Fix them in the editor first.', fields: (e.details as { fields?: Record<string, string> })?.fields });
    else throw e;
  }
  blockers.push(...await dependencyBlockers(env, res, draft));
  const hasChanges = !isLive || liveRev.content_hash !== hash;
  if (!hasChanges) blockers.push({ code: 'no_changes', message: 'The live site already shows exactly this version.' });

  return {
    item: { id, type: res.type, label: label(res, doc), status: meta.status, updated_at: meta.updated_at },
    live: isLive ? { revision_id: liveRev.id, revision_number: liveRev.revision_number, published_at: meta.published_at, published_by: liveRev.created_by } : null,
    previously_published: meta.status === 'unpublished' && liveRev ? { revision_id: liveRev.id, revision_number: liveRev.revision_number } : null,
    draft_hash: hash,
    has_changes: hasChanges,
    changes: diff(live, draft),
    requirements: requirements(res, draft, live),
    blockers,
    can_publish: blockers.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Publish
// ---------------------------------------------------------------------------

export interface PublishOptions {
  expectedUpdatedAt?: string | null;
  confirm?: unknown;
  confirmations?: Record<string, unknown>;
  note?: string | null;
  ipHash?: string;
}

function preconditions(meta: { updated_at: string } | null, opts: PublishOptions, what: string) {
  if (!meta) throw new HttpError(404, 'not_found', 'Item not found.');
  if (opts.confirm !== true) throw new HttpError(422, 'confirmation_required', `${what} must be confirmed.`, { confirmation: 'confirm' });
  if (!opts.expectedUpdatedAt) throw new HttpError(428, 'precondition_required', 'expected_updated_at is required, so exactly the reviewed version is used.');
  if (opts.expectedUpdatedAt !== meta.updated_at) {
    throw new HttpError(409, 'edit_conflict', 'This item changed since you reviewed it. Review the changes again.', { updated_at: meta.updated_at });
  }
}

function cleanNote(note: unknown): string | null {
  if (typeof note !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const n = note.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
  return n || null;
}

export async function publish(env: Env, res: Resource, id: string, admin: AdminIdentity, opts: PublishOptions) {
  requireOwner(admin);
  const meta = await itemMeta(env, res, id);
  preconditions(meta, opts, 'Publishing');
  const doc = (await loadDocument(env, res, id)) as Doc;
  const draft = snapshotOf(doc);
  const { json, hash } = await hashOf(draft);
  const liveRev = await revision(env, res, id, meta!.published_revision_id);
  const isLive = meta!.status === 'published' && liveRev;
  if (isLive && liveRev.content_hash === hash) throw new HttpError(409, 'no_changes', 'The live site already shows exactly this version.');

  await validateSnapshot(env, res, draft, 'draft_invalid');
  const deps = await dependencyBlockers(env, res, draft);
  if (deps.length) throw new HttpError(409, deps[0].code, deps[0].message, { items: deps[0].items });
  assertRequirements(requirements(res, draft, isLive ? JSON.parse(liveRev.snapshot_json) : null), opts.confirmations ?? {});

  const revId = newId();
  const histId = newId();
  const now = nowIso();
  const note = cleanNote(opts.note);
  const results = await runGuarded(env, [
    env.DB.prepare(
      `INSERT INTO content_revisions (id, entity_type, entity_id, revision_number, kind, snapshot_json, content_hash, note, created_by, created_at)
       SELECT ?, ?, ?, (SELECT coalesce(max(revision_number), 0) + 1 FROM content_revisions WHERE entity_type = ? AND entity_id = ?), 'publish', ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM ${res.table} WHERE id = ? AND updated_at = ?)`,
    ).bind(revId, res.entityType, id, res.entityType, id, json, hash, note, admin.email, now, id, meta!.updated_at),
    // Fails the whole batch (foreign key) if the guarded insert above did not happen.
    env.DB.prepare(`UPDATE ${res.table} SET status = 'published', published_revision_id = ?, published_at = ? WHERE id = ?`).bind(revId, now, id),
    env.DB.prepare(
      'INSERT INTO publication_history (id, entity_type, entity_id, action, revision_id, previous_revision_id, actor_email, note, created_at) VALUES (?, ?, ?, \'publish\', ?, ?, ?, ?, ?)',
    ).bind(histId, res.entityType, id, revId, isLive ? liveRev.id : null, admin.email, note, now),
    publishVersionStmt(env, now),
    auditStmt(env, admin.email, 'publish', res.entityType, id, { revision_id: revId }, opts.ipHash),
  ]);
  void results;
  const rev = await revision(env, res, id, revId);
  return { item: await loadDocument(env, res, id), revision: { id: revId, revision_number: rev?.revision_number, published_at: now } };
}

// ---------------------------------------------------------------------------
// Unpublish
// ---------------------------------------------------------------------------

export async function unpublish(env: Env, res: Resource, id: string, admin: AdminIdentity, opts: PublishOptions) {
  requireOwner(admin);
  if (res.singletonIds) {
    throw new HttpError(405, 'cannot_unpublish', 'The profile, skills and homepage sections cannot be unpublished. Hide a section with its "Visible" setting, or roll back to an earlier version.');
  }
  const meta = await itemMeta(env, res, id);
  preconditions(meta, opts, 'Unpublishing');
  if (meta!.status !== 'published') throw new HttpError(409, 'not_published', 'This item is not published.');
  if (res.type === 'case-studies') {
    const { results } = await env.DB.prepare("SELECT id, name FROM projects WHERE case_study_id = ? AND status = 'published' AND deleted_at IS NULL").bind(id).all<{ id: string; name: string }>();
    if (results.length) {
      throw new HttpError(409, 'in_use', 'Published project cards link to this case study. Unpublish or change them first.',
        { items: results.map((r) => ({ type: 'projects', id: r.id, label: r.name })) });
    }
  }
  const histId = newId();
  const now = nowIso();
  const note = cleanNote(opts.note);
  // Every statement is conditional on the guarded history row, so a stale request changes nothing.
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO publication_history (id, entity_type, entity_id, action, revision_id, previous_revision_id, actor_email, note, created_at)
       SELECT ?, ?, ?, 'unpublish', NULL, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ${res.table} WHERE id = ? AND updated_at = ? AND status = 'published')`,
    ).bind(histId, res.entityType, id, meta!.published_revision_id, admin.email, note, now, id, meta!.updated_at),
    env.DB.prepare(`UPDATE ${res.table} SET status = 'unpublished' WHERE id = ? AND EXISTS (SELECT 1 FROM publication_history WHERE id = ?)`).bind(id, histId),
    env.DB.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) SELECT 'publish_version', '1', ? WHERE EXISTS (SELECT 1 FROM publication_history WHERE id = ?)
       ON CONFLICT (key) DO UPDATE SET value_json = CAST(CAST(value_json AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at`,
    ).bind(now, histId),
    env.DB.prepare(
      `INSERT INTO audit_log (id, actor_email, action, entity_type, entity_id, details_json, ip_hash)
       SELECT ?, ?, 'unpublish', ?, ?, NULL, ? WHERE EXISTS (SELECT 1 FROM publication_history WHERE id = ?)`,
    ).bind(newId(), admin.email, res.entityType, id, opts.ipHash ?? null, histId),
  ]);
  if (!results[0].meta.changes) throw new HttpError(409, 'edit_conflict', 'This item changed meanwhile. Reload and try again.');
  return { item: await loadDocument(env, res, id) };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export async function listRevisions(env: Env, res: Resource, id: string) {
  const meta = await itemMeta(env, res, id);
  if (!meta) throw new HttpError(404, 'not_found', 'Item not found.');
  const [revs, events] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, revision_number, kind, note, created_by, created_at, content_hash FROM content_revisions
       WHERE entity_type = ? AND entity_id = ? ORDER BY revision_number DESC LIMIT 200`,
    ).bind(res.entityType, id),
    env.DB.prepare(
      `SELECT h.id, h.action, h.revision_id, h.previous_revision_id, h.actor_email, h.note, h.created_at,
              r.revision_number AS revision_number, p.revision_number AS previous_revision_number
       FROM publication_history h
       LEFT JOIN content_revisions r ON r.id = h.revision_id
       LEFT JOIN content_revisions p ON p.id = h.previous_revision_id
       WHERE h.entity_type = ? AND h.entity_id = ? ORDER BY h.created_at DESC LIMIT 200`,
    ).bind(res.entityType, id),
  ]);
  const liveId = meta.status === 'published' ? meta.published_revision_id : null;
  return {
    status: meta.status,
    live_revision_id: liveId,
    revisions: (revs.results as Row[]).map((r) => ({ ...r, is_live: r.id === liveId })),
    events: events.results,
  };
}

export async function getRevision(env: Env, res: Resource, id: string, revId: string) {
  const meta = await itemMeta(env, res, id);
  const rev = meta && await revision(env, res, id, revId);
  if (!meta || !rev) throw new HttpError(404, 'not_found', 'Version not found.');
  const doc = (await loadDocument(env, res, id)) as Doc;
  const snapshot = snapshotOf(JSON.parse(rev.snapshot_json));
  const liveRev = meta.status === 'published' ? await revision(env, res, id, meta.published_revision_id) : null;
  const live = liveRev ? JSON.parse(liveRev.snapshot_json) as Row : null;
  const draft = snapshotOf(doc);
  return {
    revision: { id: rev.id, revision_number: rev.revision_number, kind: rev.kind, note: rev.note, created_by: rev.created_by, created_at: rev.created_at, is_live: liveRev?.id === rev.id },
    snapshot,
    changes_vs_live: diff(live, snapshot),
    changes_vs_draft: diff(draft, snapshot),
    draft_matches_live: !!liveRev && liveRev.content_hash === (await hashOf(draft)).hash,
    can_roll_back: rev.kind === 'publish' && !(liveRev && liveRev.content_hash === rev.content_hash),
    requirements: rev.kind === 'publish' ? requirements(res, snapshot, live) : [],
  };
}

// ---------------------------------------------------------------------------
// Rollback
// ---------------------------------------------------------------------------

export interface RollbackOptions extends PublishOptions { revisionId?: unknown; discardDraftChanges?: unknown }

export async function rollback(env: Env, res: Resource, id: string, admin: AdminIdentity, opts: RollbackOptions) {
  requireOwner(admin);
  const meta = await itemMeta(env, res, id);
  preconditions(meta, opts, 'Rolling back');
  if (typeof opts.revisionId !== 'string') throw new HttpError(422, 'validation_failed', 'Choose a published version to restore.', { fields: { revision_id: 'Required.' } });
  const target = await revision(env, res, id, opts.revisionId);
  if (!target || target.kind !== 'publish') throw new HttpError(404, 'not_found', 'Published version not found.');

  const liveRev = await revision(env, res, id, meta!.published_revision_id);
  const isLive = meta!.status === 'published' && liveRev;
  if (isLive && liveRev.content_hash === target.content_hash) throw new HttpError(409, 'already_live', 'The live site already shows this version.');

  // The current draft is replaced. If it holds edits that were never published, require an explicit decision.
  const draftDoc = (await loadDocument(env, res, id)) as Doc;
  const draftHash = (await hashOf(snapshotOf(draftDoc))).hash;
  const draftIsUnpublishedWork = draftHash !== target.content_hash && !(liveRev && liveRev.content_hash === draftHash);
  if (draftIsUnpublishedWork && opts.discardDraftChanges !== true) {
    throw new HttpError(409, 'draft_has_changes', 'The draft has changes that were never published. Rolling back replaces them; confirm that you want to discard them (they stay in the version history).');
  }

  const snapshot = snapshotOf(JSON.parse(target.snapshot_json));
  const v = await validateSnapshot(env, res, snapshot, 'rollback_invalid');
  await assertSlugFree(env, res, v.row.slug, id);
  const deps = await dependencyBlockers(env, res, snapshot);
  if (deps.length) throw new HttpError(409, deps[0].code, deps[0].message, { items: deps[0].items });
  assertRequirements(requirements(res, snapshot, isLive ? JSON.parse(liveRev.snapshot_json) : null), opts.confirmations ?? {});
  guardHomepageNoindex(res, v, opts.confirmations ?? {});

  // Keep the replaced draft as a checkpoint, so nothing is lost.
  // (writeDraftRevision does not touch updated_at, so the guard below still detects concurrent saves.)
  await writeDraftRevision(env, res, id, admin.email);

  const revId = newId();
  const now = nowIso();
  const note = cleanNote(opts.note) ?? `Rolled back to version ${target.revision_number}`;
  const rowCols = Object.keys(res.schema);
  await runGuarded(env, [
    env.DB.prepare(
      `INSERT INTO content_revisions (id, entity_type, entity_id, revision_number, kind, snapshot_json, content_hash, note, created_by, created_at)
       SELECT ?, ?, ?, (SELECT coalesce(max(revision_number), 0) + 1 FROM content_revisions WHERE entity_type = ? AND entity_id = ?), 'publish', ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM ${res.table} WHERE id = ? AND updated_at = ?)`,
    ).bind(revId, res.entityType, id, res.entityType, id, target.snapshot_json, target.content_hash, note, admin.email, now, id, meta!.updated_at),
    env.DB.prepare(
      `UPDATE ${res.table} SET ${rowCols.map((c) => `${c} = ?`).join(', ')}, updated_at = ?, status = 'published', published_revision_id = ?, published_at = ? WHERE id = ?`,
    ).bind(...rowCols.map((c) => v.row[c] ?? null), now, revId, now, id),
    ...documentStatements(env, res, id, v, true),
    env.DB.prepare(
      'INSERT INTO publication_history (id, entity_type, entity_id, action, revision_id, previous_revision_id, actor_email, note, created_at) VALUES (?, ?, ?, \'rollback\', ?, ?, ?, ?, ?)',
    ).bind(newId(), res.entityType, id, revId, isLive ? liveRev.id : null, admin.email, note, now),
    publishVersionStmt(env, now),
    auditStmt(env, admin.email, 'rollback', res.entityType, id, { to_revision: target.id, new_revision: revId }, opts.ipHash),
  ]);

  const item = await loadDocument(env, res, id);
  const restoredHash = (await hashOf(snapshotOf(item as Row))).hash;
  return { item, revision: { id: revId, published_at: now, restored_from: target.revision_number }, draft_restored_exactly: restoredHash === target.content_hash };
}
