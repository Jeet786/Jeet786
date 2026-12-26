// Stage 7: publishing, preview, version history, rollback.
//   node scripts/test-stage7.mjs [screenshotDir]
// Loads the migrated content into a fresh local D1 (everything is a draft), then
// exercises the protected publishing API and the dashboard against it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { chromium } from 'playwright-core';
import { BASE, call, cleanup, d1, d1rows, makeChecker, prepare, startServer, token, waitReady } from './lib/harness.mjs';

const SHOTS = process.argv[2] ?? 'scripts/.screens';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EDITOR = 'editor@example.test';
const { results, check } = makeChecker();
const WRANGLER = ['node_modules/wrangler/bin/wrangler.js'];
const seed = (file) => execFileSync('node', [...WRANGLER, 'd1', 'execute', 'portfolio-cms', '--local', '--file', file], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
const C = '/api/admin/content';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const get = async (type, id) => (await call(`${C}/${type}/${id}`)).json?.item;
const save = async (type, id, patch, extra = {}) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}`, { method: 'PUT', body: { data: { ...cur, ...patch(cur) }, expected_updated_at: cur.updated_at, ...extra } });
};
const preview = async (type, id, auth) => call(`${C}/${type}/${id}/publish`, auth ? { auth } : {});
const publish = async (type, id, body = {}, opts = {}) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}/publish`, { method: 'POST', body: { confirm: true, expected_updated_at: cur.updated_at, ...body }, ...opts });
};
const unpublish = async (type, id, body = {}, opts = {}) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}/unpublish`, { method: 'POST', body: { confirm: true, expected_updated_at: cur?.updated_at, ...body }, ...opts });
};
const rollback = async (type, id, revision_id, body = {}, opts = {}) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}/rollback`, { method: 'POST', body: { revision_id, confirm: true, expected_updated_at: cur.updated_at, ...body }, ...opts });
};
const history = async (type, id) => (await call(`${C}/${type}/${id}/revisions`)).json;
const liveRev = async (type, id) => {
  const h = await history(type, id);
  return h.live_revision_id ? (await call(`${C}/${type}/${id}/revisions/${h.live_revision_id}`)).json : null;
};
const pubVersion = () => Number(JSON.parse(d1rows("SELECT value_json FROM site_settings WHERE key = 'publish_version'")[0]?.value_json ?? '0'));
const statusCounts = () => d1rows(`SELECT
  (SELECT COUNT(*) FROM case_studies WHERE status = 'published') cs, (SELECT COUNT(*) FROM projects WHERE status = 'published') pj,
  (SELECT COUNT(*) FROM experience WHERE status = 'published') ex, (SELECT COUNT(*) FROM consultation_services WHERE status = 'published') co,
  (SELECT COUNT(*) FROM page_sections WHERE status = 'published') se, (SELECT COUNT(*) FROM profile WHERE status = 'published') pr`)[0];
const SYS = new Set(['status', 'published_revision_id', 'published_at', 'created_at', 'updated_at', 'deleted_at', 'has_pending_changes']);
const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SYS.has(k) ? undefined : v)));
const same = (a, b) => JSON.stringify(strip(a)) === JSON.stringify(strip(b));

function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h, 120))), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------
async function api() {
  // ---------------- Starting point ----------------
  const c0 = statusCounts();
  check('drafts', 'all migrated content starts as drafts (nothing published)', Object.values(c0).every((n) => n === 0), JSON.stringify(c0));
  check('drafts', 'no publish revisions or publication history exist yet', d1rows("SELECT (SELECT COUNT(*) FROM content_revisions WHERE kind = 'publish') a, (SELECT COUNT(*) FROM publication_history) b")[0].a === 0, '');
  const dare = await get('projects', 'proj-dareaisearch');
  check('decisions', 'DareAISearch card tag spelled "Semrush AIO"', dare.technologies.includes('Semrush AIO') && !dare.technologies.includes('SEMrush AIO'), JSON.stringify(dare.technologies));
  check('decisions', 'no "SEMrush" spelling left in the migrated content', d1rows("SELECT COUNT(*) n FROM technologies WHERE name GLOB '*SEMrush*'")[0].n === 0, '');
  const db = await get('projects', 'proj-decisionboard');
  check('decisions', 'Decisionboard card stores no stray line break between rows and tags', !JSON.stringify(db).includes('<br/>\\n') && !/<br\s*\/?>\s*$/.test(db.highlights.at(-1)?.body_html ?? ''), '');

  // ---------------- Permissions ----------------
  let r = await call(`${C}/case-studies/cs-05/publish`, { auth: false });
  check('permissions', 'preview without sign-in → 401', r.status === 401, r.status);
  r = await call(`${C}/case-studies/cs-05/publish`, { method: 'POST', body: { confirm: true }, auth: false });
  check('permissions', 'publish without sign-in → 401', r.status === 401, r.status);
  for (const p of ['unpublish', 'rollback']) {
    r = await call(`${C}/case-studies/cs-05/${p}`, { method: 'POST', body: { confirm: true }, auth: false });
    check('permissions', `${p} without sign-in → 401`, r.status === 401, r.status);
  }
  r = await call(`${C}/case-studies/cs-05/revisions`, { auth: false });
  check('permissions', 'version history without sign-in → 401', r.status === 401, r.status);
  r = await call(`${C}/case-studies/cs-05/publish`, { auth: token({ exp: Math.floor(Date.now() / 1000) - 600 }) });
  check('permissions', 'expired sign-in → 401', r.status === 401, r.status);
  r = await call(`${C}/case-studies/cs-05/publish`, { method: 'POST', body: { confirm: true }, origin: 'https://evil.example' });
  check('permissions', 'cross-site publish → 403', r.status === 403, r.status);
  {
    const res = await fetch(`${BASE}${C}/case-studies/cs-05/publish`, { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': token(), Origin: BASE, 'Content-Type': 'application/json' }, body: '{"confirm":true}' });
    check('permissions', 'publish without the admin request header → 403', res.status === 403, res.status);
    const res2 = await fetch(`${BASE}${C}/case-studies/cs-05/publish`, { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': token(), Origin: BASE, 'X-Requested-With': 'portfolio-admin', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'confirm=true' });
    check('permissions', 'publish as a plain form post → refused', res2.status === 415 || res2.status === 403 || res2.status === 400, res2.status);
  }
  r = await call(`${C}/case-studies/cs-05/publish`, { auth: token({ email: 'stranger@example.test' }) });
  check('permissions', 'signed-in account not on the allow-list → 403', r.status === 403, r.status);
  const ed = token({ email: EDITOR });
  r = await preview('case-studies', 'cs-05', ed);
  check('permissions', 'editor role can view the publish preview', r.status === 200, r.status);
  r = await publish('case-studies', 'cs-05', {}, { auth: ed });
  check('permissions', 'editor role cannot publish → 403', r.status === 403 && r.json?.error?.code === 'forbidden', r.text);
  r = await unpublish('case-studies', 'cs-05', {}, { auth: ed });
  check('permissions', 'editor role cannot unpublish → 403', r.status === 403, r.text);
  r = await rollback('case-studies', 'cs-05', 'x', {}, { auth: ed });
  check('permissions', 'editor role cannot roll back → 403', r.status === 403, r.text);
  r = await call(`${C}/case-studies/cs-05/publish`, { method: 'PUT', body: {} });
  check('permissions', 'unsupported method on publish is refused (404/405)', r.status === 405 || r.status === 404, r.status);
  r = await call(`${C}/nonsense/cs-05/publish`);
  check('validation', 'unknown content type → 404', r.status === 404, r.status);
  r = await call(`${C}/case-studies/does-not-exist/publish`);
  check('validation', 'unknown item → 404', r.status === 404, r.status);
  r = await call(`${C}/case-studies/cs-05/revisions/${encodeURIComponent("1' OR '1'='1")}`);
  check('validation', 'injection attempt in a version id → 404, nothing leaked', r.status === 404 || r.status === 400, r.status);
  check('permissions', 'refused attempts published nothing', Object.values(statusCounts()).every((n) => n === 0), JSON.stringify(statusCounts()));

  // ---------------- Preview ----------------
  r = await preview('case-studies', 'cs-05');
  const pv = r.json;
  check('preview', 'preview of a never-published item lists every field that goes live', r.status === 200 && pv.live === null && pv.changes.length > 5 && pv.can_publish === true, r.text.slice(0, 300));
  check('preview', 'preview includes the full page body as a line diff', pv.changes.some((c) => c.path === 'body_html' && Array.isArray(c.lines)), '');
  check('preview', 'preview is read-only: nothing published, no revision written', statusCounts().cs === 0 && d1rows("SELECT COUNT(*) n FROM content_revisions WHERE kind = 'publish'")[0].n === 0, '');
  r = await preview('projects', 'proj-decisionboard');
  check('preview', 'project linked to an unpublished case study shows a dependency blocker', r.json.can_publish === false && r.json.blockers.some((b) => b.code === 'dependency_unpublished' && b.items[0].id === 'cs-decisionboard'), JSON.stringify(r.json.blockers));
  r = await preview('consultation', 'consult-1on1-call');
  check('preview', 'consultation preview requires explicit price confirmation', r.json.requirements.some((q) => q.type === 'price_change'), JSON.stringify(r.json.requirements).slice(0, 200));

  // ---------------- Publish: failure cases ----------------
  const v0 = pubVersion();
  r = await publish('case-studies', 'cs-05', { confirm: undefined });
  check('publish-fail', 'publish without confirm → 422', r.status === 422 && r.json?.error?.code === 'confirmation_required', r.text);
  r = await call(`${C}/case-studies/cs-05/publish`, { method: 'POST', body: { confirm: true } });
  check('publish-fail', 'publish without the reviewed version (expected_updated_at) → 428', r.status === 428, r.text);
  r = await publish('case-studies', 'cs-05', { expected_updated_at: '2000-01-01T00:00:00.000Z' });
  check('publish-fail', 'publish of a stale review → 409 edit_conflict', r.status === 409 && r.json?.error?.code === 'edit_conflict', r.text);
  r = await call(`${C}/case-studies/cs-05/publish`, { method: 'POST', body: { confirm: 'yes', expected_updated_at: (await get('case-studies', 'cs-05')).updated_at } });
  check('publish-fail', 'confirm must be literally true', r.status === 422, r.text);
  r = await publish('projects', 'proj-decisionboard');
  check('publish-fail', 'publishing a card whose case study is unpublished → 409', r.status === 409 && r.json?.error?.code === 'dependency_unpublished', r.text);
  r = await publish('consultation', 'consult-1on1-call');
  check('publish-fail', 'consultation without price confirmation → 422', r.status === 422 && r.json?.error?.details?.confirmation === 'price_change', r.text);
  r = await publish('consultation', 'consult-1on1-call', { confirmations: { price_change: 'true' } });
  check('publish-fail', 'price confirmation must be literally true', r.status === 422, r.text);
  // An invalid draft (bypassing the editor) can never be published.
  const cs08 = await get('case-studies', 'cs-08');
  d1(`UPDATE case_studies SET slug = 'Not A Valid Slug!' WHERE id = 'cs-08'`);
  r = await preview('case-studies', 'cs-08');
  check('publish-fail', 'preview flags an invalid draft as a blocker', r.json?.blockers?.some((b) => b.code === 'validation_failed'), JSON.stringify(r.json?.blockers));
  r = await publish('case-studies', 'cs-08');
  check('publish-fail', 'invalid draft → 409 draft_invalid', r.status === 409 && r.json?.error?.code === 'draft_invalid', r.text);
  d1(`UPDATE case_studies SET slug = '${cs08.slug}' WHERE id = 'cs-08'`);
  r = await call(`${C}/case-studies/cs-05/publish`, { method: 'POST', body: { confirm: true, expected_updated_at: (await get('case-studies', 'cs-05')).updated_at, note: 'x'.repeat(9000) } });
  check('publish-fail', 'oversized request body → 413', r.status === 413, r.status);
  check('publish-fail', 'no failed attempt changed the live site', Object.values(statusCounts()).every((n) => n === 0) && pubVersion() === v0, JSON.stringify(statusCounts()));

  // ---------------- Publish: success ----------------
  const others = d1rows("SELECT id, updated_at, status FROM case_studies WHERE id != 'cs-05' ORDER BY id");
  const draft05 = await get('case-studies', 'cs-05');
  r = await publish('case-studies', 'cs-05', { note: 'First publish of case study 05' });
  check('publish', 'publish with confirm and the reviewed version → 200', r.status === 200 && r.json.item.status === 'published', r.text.slice(0, 300));
  const v1id = r.json?.revision?.id;
  const live1 = await liveRev('case-studies', 'cs-05');
  check('publish', 'live version is an exact snapshot of the saved draft', same(live1.snapshot, draft05), '');
  check('publish', 'version history records the publish with its note', (await history('case-studies', 'cs-05')).events.some((e) => e.action === 'publish' && e.note === 'First publish of case study 05'), '');
  check('publish', 'publish_version advanced by exactly one', pubVersion() === v0 + 1, `${v0} -> ${pubVersion()}`);
  check('publish', 'audit log records who published', d1rows("SELECT COUNT(*) n FROM audit_log WHERE action = 'publish' AND entity_id = 'cs-05' AND actor_email = 'owner@example.test'")[0].n === 1, '');
  const others2 = d1rows("SELECT id, updated_at, status FROM case_studies WHERE id != 'cs-05' ORDER BY id");
  check('isolation', 'publishing one case study left all other drafts untouched', JSON.stringify(others) === JSON.stringify(others2), '');
  const sc = statusCounts();
  check('isolation', 'exactly one item is published site-wide', sc.cs === 1 && sc.pj + sc.ex + sc.co + sc.se + sc.pr === 0, JSON.stringify(sc));
  r = await publish('case-studies', 'cs-05');
  check('publish', 're-publishing an unchanged item → 409 no_changes', r.status === 409 && r.json?.error?.code === 'no_changes', r.text);

  // ---------------- Save draft after publish ----------------
  const pv1 = pubVersion();
  r = await save('case-studies', 'cs-05', (c) => ({ title: `${c.title} (edited)`, technologies: [...c.technologies.slice(1), { ...c.technologies[0], name: 'Stage 7 Test Tool' }], body_html: c.body_html.replace('</p>', ' Added sentence.</p>'), seo: { ...c.seo, meta_description: 'Edited description for testing.' } }));
  check('draft', 'saving a draft of a published item succeeds', r.status === 200, r.text.slice(0, 200));
  const live1b = await liveRev('case-studies', 'cs-05');
  check('draft', 'saving a draft does not change the live version', live1b.revision.id === v1id && same(live1b.snapshot, draft05), '');
  check('draft', 'saving a draft does not bump publish_version', pubVersion() === pv1, '');
  const listed = (await call(`${C}/case-studies?per_page=50`)).json.items.find((i) => i.id === 'cs-05');
  check('draft', 'item is flagged as having unpublished changes', listed?.has_pending_changes === 1 && listed.status === 'published', JSON.stringify(listed));
  r = await preview('case-studies', 'cs-05');
  const paths = r.json.changes.map((c) => c.path);
  check('preview', 'preview of a changed item lists exactly the changed fields', paths.includes('title') && paths.includes('body_html') && paths.includes('seo.meta_description') && paths.filter((x) => x.startsWith('technologies')).length === 2 && paths.includes('technologies[Stage 7 Test Tool]') && !paths.includes('summary'), paths.join(', '));
  const titleChange = r.json.changes.find((c) => c.path === 'title');
  check('preview', 'each change shows the live value and the new value', titleChange.before === draft05.title && titleChange.after === `${draft05.title} (edited)`, JSON.stringify(titleChange));
  const bodyChange = r.json.changes.find((c) => c.path === 'body_html');
  check('preview', 'long text shows only the changed lines with context', bodyChange.lines.some((l) => l.op === '+' && l.text.includes('Added sentence.')) && bodyChange.lines.length < draft05.body_html.split('\n').length, '');
  r = await publish('case-studies', 'cs-05', { note: 'Second version' });
  check('publish', 'publishing the edited draft → 200 and a second live version', r.status === 200, r.text.slice(0, 200));
  const v2id = r.json?.revision?.id;
  const draftV2 = await get('case-studies', 'cs-05');

  // ---------------- Concurrency: publish races a save ----------------
  {
    let leaked = 0; let ok = 0;
    for (let i = 0; i < 4; i++) {
      const cur = await get('case-studies', 'cs-10');
      const [p] = await Promise.all([
        call(`${C}/case-studies/cs-10/publish`, { method: 'POST', body: { confirm: true, expected_updated_at: cur.updated_at } }),
        call(`${C}/case-studies/cs-10`, { method: 'PUT', body: { data: { ...cur, summary: `${cur.summary} [race ${i}]` }, expected_updated_at: cur.updated_at } }),
      ]);
      if (p.status === 200) {
        ok++;
        const lv = await liveRev('case-studies', 'cs-10');
        if (lv.snapshot.summary !== cur.summary) leaked++;
      }
    }
    check('concurrency', 'a save racing a publish never puts unreviewed text live', leaked === 0, `${ok} publishes won the race, ${leaked} leaked`);
    const integrity = d1rows("SELECT COUNT(*) n FROM case_studies c LEFT JOIN content_revisions r ON r.id = c.published_revision_id WHERE c.published_revision_id IS NOT NULL AND (r.id IS NULL OR r.entity_id != c.id OR r.kind != 'publish')")[0].n;
    check('concurrency', 'every live pointer references a publish snapshot of the same item', integrity === 0, integrity);
  }

  // ---------------- Version history ----------------
  const h = await history('case-studies', 'cs-05');
  const pubs = h.revisions.filter((x) => x.kind === 'publish');
  check('history', 'history lists both published versions, newest first, with the live one marked', pubs.length === 2 && pubs[0].id === v2id && pubs[0].is_live && !pubs[1].is_live, JSON.stringify(pubs.map((p) => [p.revision_number, p.is_live])));
  check('history', 'history also keeps draft saves', h.revisions.some((x) => x.kind === 'draft'), '');
  check('history', 'publish events record who and when', h.events.length === 2 && h.events.every((e) => e.actor_email === 'owner@example.test' && e.created_at), JSON.stringify(h.events).slice(0, 200));
  r = await call(`${C}/case-studies/cs-05/revisions/${v1id}`);
  check('history', 'an old version shows its differences from the live site', r.status === 200 && r.json.changes_vs_live.some((c) => c.path === 'title') && r.json.can_roll_back === true, r.text.slice(0, 200));
  const foreign = d1rows("SELECT id FROM content_revisions WHERE entity_id = 'cs-10' AND kind = 'publish' LIMIT 1")[0]?.id;
  r = await call(`${C}/case-studies/cs-05/revisions/${foreign}`);
  check('history', "another item's version can't be read through this item → 404", r.status === 404, r.status);

  // ---------------- Rollback ----------------
  r = await rollback('case-studies', 'cs-05', v2id);
  check('rollback', 'rolling back to the version already live → 409 already_live', r.status === 409 && r.json?.error?.code === 'already_live', r.text);
  r = await rollback('case-studies', 'cs-05', foreign);
  check('rollback', "rolling back to another item's version → 404", r.status === 404, r.text);
  const draftRev = h.revisions.find((x) => x.kind === 'draft');
  r = await rollback('case-studies', 'cs-05', draftRev.id);
  check('rollback', 'rolling back to a draft save (never published) → 404', r.status === 404, r.text);
  r = await rollback('case-studies', 'cs-05', v1id, { confirm: undefined });
  check('rollback', 'rollback without confirm → 422', r.status === 422, r.text);
  r = await call(`${C}/case-studies/cs-05/rollback`, { method: 'POST', body: { revision_id: v1id, confirm: true } });
  check('rollback', 'rollback without the reviewed version → 428', r.status === 428, r.text);
  // Unpublished draft edits are protected.
  await save('case-studies', 'cs-05', (c) => ({ summary: `${c.summary} (work in progress)` }));
  const wip = await get('case-studies', 'cs-05');
  r = await rollback('case-studies', 'cs-05', v1id);
  check('rollback', 'rollback over unpublished draft edits → 409 draft_has_changes', r.status === 409 && r.json?.error?.code === 'draft_has_changes', r.text);
  check('rollback', 'the refused rollback changed nothing', (await liveRev('case-studies', 'cs-05')).revision.id === v2id && (await get('case-studies', 'cs-05')).summary === wip.summary, '');
  const pvR = pubVersion();
  r = await rollback('case-studies', 'cs-05', v1id, { discard_draft_changes: true });
  check('rollback', 'rollback with discard_draft_changes → 200', r.status === 200, r.text.slice(0, 300));
  check('rollback', 'server confirms the draft was restored exactly', r.json?.draft_restored_exactly === true, '');
  const after = await get('case-studies', 'cs-05');
  check('rollback', 'complete state restored: every field, body, technologies and SEO equal version 1', same(after, draft05), JSON.stringify(Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(draft05[k]))));
  check('rollback', 'technology links in the database match version 1', JSON.stringify(after.technologies) === JSON.stringify(draft05.technologies) && d1rows("SELECT COUNT(*) n FROM case_study_technologies WHERE case_study_id = 'cs-05'")[0].n === draft05.technologies.length, '');
  const lvR = await liveRev('case-studies', 'cs-05');
  check('rollback', 'live site now shows version 1 content', same(lvR.snapshot, draft05) && lvR.revision.revision_number > 2, '');
  check('rollback', 'rollback is recorded as a new version, so it can itself be undone', lvR.revision.note === `Rolled back to version ${(await history('case-studies', 'cs-05')).revisions.find((x) => x.id === v1id).revision_number}`, lvR.revision.note);
  check('rollback', 'the discarded work-in-progress draft is kept in the history', (await history('case-studies', 'cs-05')).revisions.filter((x) => x.kind === 'draft').length > 0
    && d1rows("SELECT COUNT(*) n FROM content_revisions WHERE entity_id = 'cs-05' AND kind = 'draft' AND snapshot_json LIKE '%(work in progress)%'")[0].n === 1, '');
  check('rollback', 'publish_version advanced, history and audit recorded', pubVersion() === pvR + 1 && (await history('case-studies', 'cs-05')).events[0].action === 'rollback'
    && d1rows("SELECT COUNT(*) n FROM audit_log WHERE action = 'rollback' AND entity_id = 'cs-05'")[0].n === 1, '');
  r = await rollback('case-studies', 'cs-05', v2id);
  check('rollback', 'rolling forward again to version 2 works', r.status === 200 && same(await get('case-studies', 'cs-05'), draftV2), r.text.slice(0, 200));

  // Slug collision on rollback
  {
    const c6 = await get('case-studies', 'cs-06');
    await publish('case-studies', 'cs-06');
    const c6v1 = (await history('case-studies', 'cs-06')).live_revision_id;
    await save('case-studies', 'cs-06', () => ({ slug: `${c6.slug}-renamed` }));
    await publish('case-studies', 'cs-06');
    await save('case-studies', 'cs-07', () => ({ slug: c6.slug }));
    r = await rollback('case-studies', 'cs-06', c6v1);
    check('rollback', "rolling back to a URL now used by another item → 409 slug_taken", r.status === 409 && r.json?.error?.code === 'slug_taken', r.text);
    const c7 = await get('case-studies', 'cs-07');
    await save('case-studies', 'cs-07', () => ({ slug: d1rows("SELECT slug FROM case_studies WHERE id = 'cs-07'")[0].slug === c6.slug ? 'case-study-07-tmp' : c7.slug }));
  }

  // Images used by any published version (even an earlier one) cannot be deleted,
  // so rolling back to that version always works (Stage 8 decision).
  {
    const f = new FormData();
    f.set('file', new Blob([png(4, 3)]), 'thumb.png');
    f.set('alt_text', 'Test thumbnail');
    const up = await call('/api/admin/media', { method: 'POST', form: f });
    const mid = up.json?.item?.id;
    await save('projects', 'proj-geardrift', () => ({ thumbnail_media_id: mid }));
    await publish('projects', 'proj-geardrift');
    const g1 = (await history('projects', 'proj-geardrift')).live_revision_id;
    r = await call(`/api/admin/media/${mid}`, { method: 'DELETE', body: { confirm: true } });
    check('media', 'an image used by the live site cannot be deleted', r.status === 409, r.text);
    await save('projects', 'proj-geardrift', () => ({ thumbnail_media_id: null }));
    await publish('projects', 'proj-geardrift');
    const g2 = (await history('projects', 'proj-geardrift')).live_revision_id;
    r = await call(`/api/admin/media/${mid}`, { method: 'DELETE', body: { confirm: true } });
    check('media', 'an image used only by an earlier published version cannot be deleted → 409 in_use', r.status === 409 && r.json?.error?.code === 'in_use' && /earlier published version/.test(r.json?.error?.message), r.text);
    r = await call(`/api/admin/media/${mid}`);
    check('media', 'its usage lists the earlier published version', (r.json?.usage ?? []).some((u) => u.historical), JSON.stringify(r.json?.usage));
    check('media', 'the file is still stored', d1rows(`SELECT COUNT(*) n FROM media WHERE id = '${mid}'`)[0].n === 1, '');
    r = await rollback('projects', 'proj-geardrift', g1);
    check('rollback', 'rollback to the earlier version restores its image', r.status === 200 && (await get('projects', 'proj-geardrift')).thumbnail_media_id === mid, r.text);
    r = await rollback('projects', 'proj-geardrift', g2);
    check('rollback', 'rolling forward again removes it from the live card', r.status === 200 && (await get('projects', 'proj-geardrift')).thumbnail_media_id === null, r.text);
  }

  // ---------------- Consultation prices ----------------
  {
    const id = 'consult-1on1-call';
    const before = await get('consultation', id);
    r = await publish('consultation', id, { confirmations: { price_change: true } });
    check('prices', 'first consultation publish with price confirmation → 200', r.status === 200, r.text.slice(0, 200));
    const cv1 = r.json?.revision?.id;
    check('prices', 'all 49 regional prices are in the live version', (await liveRev('consultation', id)).snapshot.prices.length === 49, '');
    await save('consultation', id, (c) => ({ description: `${c.description} Edited.` }));
    r = await preview('consultation', id);
    check('prices', 'a text-only change needs no price confirmation', !r.json.requirements.some((q) => q.type === 'price_change'), JSON.stringify(r.json.requirements));
    r = await publish('consultation', id);
    check('prices', 'text-only change publishes without price confirmation', r.status === 200, r.text.slice(0, 200));
    await save('consultation', id, (c) => ({ prices: c.prices.map((p) => (p.country_code === 'US' ? { ...p, amount: p.amount + 5 } : p)) }));
    r = await preview('consultation', id);
    const req = r.json.requirements.find((q) => q.type === 'price_change');
    check('prices', 'changing one regional price requires confirmation and lists exactly that price', req && req.changes.length === 1 && /US/.test(req.changes[0].path), JSON.stringify(req?.changes));
    r = await publish('consultation', id);
    check('prices', 'price change without confirmation → 422, nothing published', r.status === 422 && (await liveRev('consultation', id)).snapshot.prices.find((p) => p.country_code === 'US').amount === before.prices.find((p) => p.country_code === 'US').amount, r.text);
    r = await publish('consultation', id, { confirmations: { price_change: true } });
    check('prices', 'price change with confirmation → 200', r.status === 200, r.text.slice(0, 200));
    r = await rollback('consultation', id, cv1);
    check('prices', 'rollback that changes prices needs price confirmation → 422', r.status === 422 && r.json?.error?.details?.confirmation === 'price_change', r.text);
    r = await rollback('consultation', id, cv1, { confirmations: { price_change: true } });
    const back = await get('consultation', id);
    check('prices', 'confirmed rollback restores all 49 prices and the text exactly', r.status === 200 && same(back, before) && back.prices.length === 49, '');
    const other = await get('consultation', 'consult-ai-idea-to-execution');
    check('prices', 'the other consultation card stayed a draft', other.status === 'draft', other.status);
  }

  // ---------------- Homepage noindex ----------------
  {
    r = await publish('profile', 'profile');
    check('noindex', 'publishing the profile (indexable) → 200', r.status === 200, r.text.slice(0, 200));
    const p1 = r.json?.revision?.id;
    const cur = await get('profile', 'profile');
    r = await call(`${C}/profile/profile`, { method: 'PUT', body: { data: { ...cur, seo: { ...cur.seo, robots_index: 0 } }, expected_updated_at: cur.updated_at, confirmations: { home_noindex: 'NOINDEX HOMEPAGE' } } });
    check('noindex', 'saving a noindex draft requires the typed phrase (given)', r.status === 200, r.text.slice(0, 200));
    r = await preview('profile', 'profile');
    check('noindex', 'publish preview warns about the noindex homepage', r.json.requirements.some((q) => q.type === 'home_noindex'), '');
    r = await publish('profile', 'profile');
    check('noindex', 'publishing noindex without the phrase → 422', r.status === 422 && r.json?.error?.details?.confirmation === 'home_noindex', r.text);
    r = await publish('profile', 'profile', { confirmations: { home_noindex: 'noindex homepage' } });
    check('noindex', 'a wrongly typed phrase is refused', r.status === 422, r.text);
    check('noindex', 'live homepage is still indexable', (await liveRev('profile', 'profile')).snapshot.seo.robots_index === 1, '');
    r = await publish('profile', 'profile', { confirmations: { home_noindex: 'NOINDEX HOMEPAGE' } });
    check('noindex', 'with the exact phrase the noindex homepage can be published', r.status === 200 && (await liveRev('profile', 'profile')).snapshot.seo.robots_index === 0, r.text.slice(0, 200));
    r = await rollback('profile', 'profile', p1);
    const prof = await get('profile', 'profile');
    check('noindex', 'rolling back restores the indexable SEO settings on the live site and in the draft', r.status === 200 && prof.seo.robots_index === 1 && (await liveRev('profile', 'profile')).snapshot.seo.robots_index === 1, r.text.slice(0, 200));
    r = await unpublish('profile', 'profile');
    check('unpublish', 'the profile cannot be unpublished → 405', r.status === 405 && r.json?.error?.code === 'cannot_unpublish', r.text);
    r = await unpublish('sections', 'about');
    check('unpublish', 'homepage sections cannot be unpublished → 405', r.status === 405, r.text);
  }

  // ---------------- Dependencies, unpublish, delete ----------------
  {
    r = await publish('case-studies', 'cs-decisionboard');
    check('dependency', 'publish the Decisionboard case study → 200', r.status === 200, r.text.slice(0, 200));
    r = await publish('projects', 'proj-decisionboard');
    check('dependency', 'then its project card can be published → 200', r.status === 200, r.text.slice(0, 200));
    r = await unpublish('case-studies', 'cs-decisionboard');
    check('dependency', 'unpublishing a case study that a live card links to → 409 in_use', r.status === 409 && r.json?.error?.code === 'in_use' && r.json.error.details.items[0].id === 'proj-decisionboard', r.text);
    r = await unpublish('projects', 'proj-decisionboard', { confirm: undefined });
    check('unpublish', 'unpublish without confirm → 422', r.status === 422, r.text);
    r = await unpublish('projects', 'proj-decisionboard', { expected_updated_at: '2000-01-01T00:00:00.000Z' });
    check('unpublish', 'unpublish of a stale view → 409', r.status === 409, r.text);
    const pvU = pubVersion();
    r = await unpublish('projects', 'proj-decisionboard');
    check('unpublish', 'unpublish the card → 200, status Unpublished', r.status === 200 && r.json.item.status === 'unpublished', r.text.slice(0, 200));
    check('unpublish', 'unpublish recorded in history, audit and publish_version', pubVersion() === pvU + 1 && (await history('projects', 'proj-decisionboard')).events[0].action === 'unpublish'
      && d1rows("SELECT COUNT(*) n FROM audit_log WHERE action = 'unpublish' AND entity_id = 'proj-decisionboard'")[0].n === 1, '');
    check('unpublish', 'unpublished item has no live version but keeps its history', (await history('projects', 'proj-decisionboard')).live_revision_id === null
      && (await history('projects', 'proj-decisionboard')).revisions.some((x) => x.kind === 'publish'), '');
    r = await unpublish('projects', 'proj-decisionboard');
    check('unpublish', 'unpublishing again → 409 not_published', r.status === 409 && r.json?.error?.code === 'not_published', r.text);
    r = await unpublish('case-studies', 'cs-decisionboard');
    check('unpublish', 'now the case study can be unpublished → 200', r.status === 200, r.text.slice(0, 200));
    r = await preview('projects', 'proj-decisionboard');
    check('unpublish', 'republish preview names the previous live version and the dependency again', r.json.previously_published?.revision_number >= 1 && r.json.blockers.some((b) => b.code === 'dependency_unpublished'), JSON.stringify(r.json.blockers));
    await publish('case-studies', 'cs-decisionboard');
    r = await publish('projects', 'proj-decisionboard');
    check('unpublish', 'republishing after unpublish → 200', r.status === 200, r.text.slice(0, 200));

    r = await publish('projects', 'proj-triquetra-events');
    r = await call(`${C}/projects/proj-triquetra-events`, { method: 'DELETE', body: { confirm: true } });
    check('delete', 'a published item cannot be deleted → 409 unpublish_first', r.status === 409 && r.json?.error?.code === 'unpublish_first', r.text);
    await unpublish('projects', 'proj-triquetra-events');
    r = await call(`${C}/projects/proj-triquetra-events`, { method: 'DELETE', body: { confirm: true } });
    check('delete', 'after unpublishing it can be deleted, and its published versions are kept', r.status === 200 && d1rows("SELECT COUNT(*) n FROM content_revisions WHERE entity_id = 'proj-triquetra-events' AND kind = 'publish'")[0].n === 1, r.text);
  }

  // ---------------- Atomicity guard at the SQL level ----------------
  {
    const before = d1rows("SELECT published_revision_id FROM case_studies WHERE id = 'cs-09'")[0];
    let failed = false;
    try {
      d1(`INSERT INTO content_revisions (id, entity_type, entity_id, revision_number, kind, snapshot_json, content_hash, created_by)
          SELECT 'GUARDTEST', 'case_study', 'cs-09', 999, 'publish', '{}', 'x', 'test' WHERE EXISTS (SELECT 1 FROM case_studies WHERE id = 'cs-09' AND updated_at = 'stale');
          UPDATE case_studies SET status = 'published', published_revision_id = 'GUARDTEST' WHERE id = 'cs-09';`);
    } catch { failed = true; }
    const afterRow = d1rows("SELECT status, published_revision_id FROM case_studies WHERE id = 'cs-09'")[0];
    check('atomicity', 'a publish whose version check fails cannot point the live site at anything (foreign key aborts it)', failed && afterRow.status === 'draft' && afterRow.published_revision_id === before.published_revision_id
      && d1rows("SELECT COUNT(*) n FROM content_revisions WHERE id = 'GUARDTEST'")[0].n === 0, JSON.stringify(afterRow));
  }

  // ---------------- Public site untouched ----------------
  for (const f of ['index.html', 'case-study-05-campaign-performance-review.html', 'decisionboard-combined.html']) {
    let body; let status;
    try {
      const path = f === 'index.html' ? '/' : `/${f.replace(/\.html$/, '')}`;
      const res = await fetch(`${BASE}${path}`);
      status = res.status; body = await res.text();
    } catch (e) { body = String(e); }
    let file = null;
    try { file = readFileSync(f, 'utf8'); } catch { /* name differs */ }
    if (file !== null) check('public', `${f} is still served byte-for-byte from the static file (Stage 8 switches rendering)`, status === 200 && body === file, status);
  }
  check('public', 'no public endpoint exposes versions or drafts', (await fetch(`${BASE}/api/admin/content/case-studies/cs-05/revisions`)).status === 401, '');
}

// ---------------------------------------------------------------------------
async function ui(browser) {
  const consoleErrors = [];
  const tok = token({}, 7200);
  const newCtx = async (viewport) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await ctx.route((u) => u.href.startsWith(BASE), (r) => r.continue({ headers: { ...r.request().headers(), 'cf-access-jwt-assertion': tok } }));
    return ctx;
  };
  const watch = (page) => {
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
  };
  const toast = (page, text) => page.locator('.toast', { hasText: text }).first().waitFor({ timeout: 8000 }).then(() => true, () => false);

  const ctx = await newCtx({ width: 1440, height: 900 });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${BASE}/admin/content/case-studies/cs-03`);
  await page.locator('[data-testid="publish"]').waitFor();
  check('ui', 'editor shows separate "Save draft" and "Publish…" buttons', await page.locator('[data-testid="save"]').innerText() === 'Save draft' && await page.locator('[data-testid="publish"]').innerText() === 'Publish…', '');
  check('ui', 'savebar explains the difference', /keeps changes private/.test(await page.locator('[data-testid="savebar-text"]').innerText()), '');
  const title = await page.inputValue('[data-field="title"]');
  await page.fill('[data-field="title"]', `${title} (UI edit)`);
  check('ui', 'Publish is disabled while there are unsaved edits', await page.locator('[data-testid="publish"]').isDisabled(), '');
  await page.click('[data-testid="save"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="save"]')?.disabled === true);
  check('ui', 'saving keeps the item a Draft', await page.locator('.page-head [data-status="draft"]').isVisible() && (await get('case-studies', 'cs-03')).status === 'draft', '');
  await page.click('[data-testid="publish"]');
  await page.locator('[data-testid="publish-changes"]').waitFor();
  check('ui', 'publish dialog previews the changes before anything goes live', await page.locator('[data-testid="publish-changes"] .change').count() > 3, '');
  check('ui', '"Publish now" stays disabled until the review box is ticked', await page.locator('[data-testid="publish-confirm"]').isDisabled(), '');
  await page.screenshot({ path: `${SHOTS}/stage7-publish-dialog.png` });
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('ui', 'cancelling the dialog publishes nothing', (await get('case-studies', 'cs-03')).status === 'draft', '');
  await page.click('[data-testid="publish"]');
  await page.locator('[data-testid="confirm-reviewed"]').check();
  await page.click('[data-testid="publish-confirm"]');
  check('ui', 'confirmed publish shows a success message', await toast(page, 'Published'), '');
  await page.locator('.page-head [data-status="published"]').waitFor();
  check('ui', 'status changes to Published', (await get('case-studies', 'cs-03')).status === 'published', '');
  check('ui', 'Unpublish… is offered for a published item', await page.locator('[data-testid="unpublish"]').isVisible(), '');

  await page.fill('[data-field="title"]', `${title} (second UI edit)`);
  await page.click('[data-testid="save"]');
  await page.locator('.page-head .badge-pending').waitFor();
  check('ui', 'saved edits to a published item show "Unpublished changes"', true);
  await page.click('[data-testid="publish"]');
  await page.locator('[data-testid="publish-changes"]').waitFor();
  check('ui', 'second publish dialog lists only the title change', await page.locator('[data-testid="publish-changes"] .change').count() === 1, await page.locator('[data-testid="publish-changes"]').innerText());
  await page.locator('[data-testid="confirm-reviewed"]').check();
  await page.click('[data-testid="publish-confirm"]');
  await toast(page, 'Published');

  await page.click('[data-testid="history-link"]');
  await page.locator('[data-testid="versions"]').waitFor();
  check('ui', 'history page lists the published versions and marks the live one', await page.locator('[data-testid="versions"] li').count() === 2 && await page.locator('[data-testid="live-badge"]').count() === 1, '');
  await page.locator('[data-testid="versions"] li').last().locator('button').click();
  await page.locator('[data-testid="rollback"]').waitFor();
  check('ui', 'an older version shows what would change on the live site', /UI edit/.test(await page.locator('[data-testid="changes-vs-live"]').innerText()), '');
  await page.screenshot({ path: `${SHOTS}/stage7-history.png`, fullPage: true });
  await page.click('[data-testid="rollback"]');
  await page.locator('[data-testid="rollback-dialog"]').waitFor();
  await page.click('[data-testid="rollback-confirm"]');
  check('ui', 'confirmed rollback shows a success message', await toast(page, 'Rolled back'), '');
  check('ui', 'rollback restored the first published title', (await get('case-studies', 'cs-03')).title === `${title} (UI edit)`, (await get('case-studies', 'cs-03')).title);

  // Consultation: the price confirmation is part of the dialog.
  await page.goto(`${BASE}/admin/content/consultation/consult-ai-idea-to-execution`);
  await page.locator('[data-testid="publish"]').click();
  await page.locator('[data-testid="price-confirm"]').waitFor();
  await page.locator('[data-testid="confirm-reviewed"]').check();
  check('ui', 'consultation publish needs the separate price confirmation too', await page.locator('[data-testid="publish-confirm"]').isDisabled(), '');
  await page.locator('[data-testid="confirm-prices"]').check();
  check('ui', 'with both boxes ticked the button is enabled', await page.locator('[data-testid="publish-confirm"]').isEnabled(), '');
  await page.screenshot({ path: `${SHOTS}/stage7-price-confirm.png` });
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('ui', 'cancelled consultation publish left it a draft', (await get('consultation', 'consult-ai-idea-to-execution')).status === 'draft', '');

  // Dependency blocker appears in the dialog.
  await unpublish('projects', 'proj-decisionboard');
  await unpublish('case-studies', 'cs-decisionboard');
  await page.goto(`${BASE}/admin/content/projects/proj-decisionboard`);
  await page.locator('[data-testid="publish"]').click();
  await page.locator('[data-testid="publish-blockers"]').waitFor();
  check('ui', 'dialog explains a blocker and disables publishing', /not published/.test(await page.locator('[data-testid="publish-blockers"]').innerText()) && await page.locator('[data-testid="publish-confirm"]').isDisabled(), '');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Mobile
  const m = await (await newCtx({ width: 390, height: 844 })).newPage();
  watch(m);
  await m.goto(`${BASE}/admin/content/case-studies/cs-03`);
  await m.locator('[data-testid="publish"]').waitFor();
  await m.fill('[data-field="summary"]', 'Mobile edit of the summary.');
  await m.click('[data-testid="save"]');
  await m.waitForFunction(() => document.querySelector('[data-testid="save"]')?.disabled === true);
  await m.click('[data-testid="publish"]');
  await m.locator('[data-testid="publish-changes"]').waitFor();
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('ui', 'publish dialog fits a 390px phone without sideways scrolling', !overflow, '');
  await m.screenshot({ path: `${SHOTS}/stage7-mobile-publish.png` });
  await m.getByRole('button', { name: 'Cancel' }).click();
  await m.goto(`${BASE}/admin/content/case-studies/cs-03/history`);
  await m.locator('[data-testid="versions"]').waitFor();
  check('ui', 'history page fits a 390px phone', !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), '');
  await m.screenshot({ path: `${SHOTS}/stage7-mobile-history.png`, fullPage: true });

  check('ui', 'no JavaScript errors in the dashboard', consoleErrors.length === 0, consoleErrors.join(' | '));
}

// ---------------------------------------------------------------------------
async function main() {
  mkdirSync(SHOTS, { recursive: true });
  execFileSync('node', ['scripts/migrate-content.mjs'], { stdio: 'ignore' });
  execFileSync('node', ['scripts/seed-consultation.mjs'], { stdio: 'ignore' });
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--config', 'admin-app/vite.config.ts'], { stdio: 'ignore' });
  execFileSync('node', ['scripts/build.mjs'], { stdio: 'ignore' });
  prepare({ adminEmails: `owner@example.test,${EDITOR}` });
  seed('seeds/0002_consultation.sql');
  seed('seeds/0003_content.sql');
  d1(`INSERT INTO admin_users (id, email, role, is_active) VALUES ('editor-user', '${EDITOR}', 'editor', 1)`);

  const server = startServer();
  let browser;
  try {
    await waitReady(server);
    await api();
    browser = await chromium.launch({ executablePath: CHROME, headless: true });
    await ui(browser);
  } catch (e) {
    console.error(e);
    check('harness', 'test run completed without crashing', false, e.message);
  } finally {
    await browser?.close();
    server.kill();
    const errs = server.getLog().split(/\n/).filter((l) => /\] Error|D1_ERROR|Uncaught/.test(l));
    if (errs.length) console.log(`\nserver errors:\n${errs.slice(0, 10).join('\n')}`);
    cleanup();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main();
void sleep;
