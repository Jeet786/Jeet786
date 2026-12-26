// Stage 6: verify the content migration against the approved static site.
//   node scripts/test-stage6.mjs [screenshotDir]
// Loads the seeds into a fresh local D1, then checks, through the protected
// admin API and directly against the source files:
//   idempotency, record counts, field-by-field equality, sanitiser/validator
//   round trips, text coverage, case-study bodies, SEO, consultation prices,
//   images and internal links, ordering, draft status, recoverable sources.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readOriginal } from './lib/original.mjs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { BASE, call, cleanup, d1, d1rows, makeChecker, prepare, startServer, token, waitReady } from './lib/harness.mjs';

const SHOTS = process.argv[2] ?? 'scripts/.screens';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SITE = 'https://jeetthakur.co.in';
const { results, check } = makeChecker();
// Regenerate the seeds first so the extract below is current.
execFileSync('node', ['scripts/migrate-content.mjs'], { stdio: 'ignore' });
execFileSync('node', ['scripts/seed-consultation.mjs'], { stdio: 'ignore' });
const extract = JSON.parse(readFileSync('seeds/0003_content.extract.json', 'utf8'));
const D = extract.docs;
const WRANGLER = ['node_modules/wrangler/bin/wrangler.js'];
const seed = (file) => execFileSync('node', [...WRANGLER, 'd1', 'execute', 'portfolio-cms', '--local', '--file', file], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
const COUNT_TABLES = ['profile', 'about_cards', 'social_links', 'page_sections', 'skill_categories', 'skills', 'experience',
  'experience_sections', 'experience_items', 'experience_technologies', 'projects', 'project_highlights', 'project_technologies',
  'project_gallery', 'case_studies', 'case_study_technologies', 'case_study_media', 'consultation_services', 'consultation_prices',
  'media', 'technologies', 'seo_metadata', 'site_settings', 'education', 'certifications', 'content_revisions', 'publication_history'];
// D1 limits compound SELECTs, so count with scalar subqueries instead of UNION.
const counts = () => d1rows(`SELECT ${COUNT_TABLES.map((t) => `(SELECT COUNT(*) FROM ${t}) AS ${t}`).join(', ')}`)[0];
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ---------------------------------------------------------------------------
const SYSTEM = new Set(['status', 'created_at', 'updated_at', 'deleted_at', 'published_revision_id', 'published_at', 'has_pending_changes']);
/** Compare every key of `want` (recursively) with `got`; returns a list of differences. */
function diff(want, got, path = '') {
  const out = [];
  if (Array.isArray(want)) {
    if (!Array.isArray(got)) return [`${path}: expected list, got ${JSON.stringify(got)?.slice(0, 80)}`];
    if (want.length !== got.length) out.push(`${path}: ${want.length} items expected, got ${got.length}`);
    want.forEach((w, i) => out.push(...diff(w, got[i], `${path}[${i}]`)));
    return out;
  }
  if (want && typeof want === 'object') {
    if (!got || typeof got !== 'object') return [`${path}: expected object, got ${JSON.stringify(got)?.slice(0, 80)}`];
    for (const [k, v] of Object.entries(want)) {
      if (k.startsWith('_') || SYSTEM.has(k)) continue;
      out.push(...diff(v, got[k], path ? `${path}.${k}` : k));
    }
    return out;
  }
  if (want !== got && !(want == null && got == null)) out.push(`${path}: expected ${JSON.stringify(want)?.slice(0, 120)}, got ${JSON.stringify(got)?.slice(0, 120)}`);
  return out;
}
const seoWant = (s) => { const { id, owner_type, owner_id, ...rest } = s; return { ...rest, jsonld_json: s.jsonld_json ? JSON.parse(s.jsonld_json) : null }; };
const normSeo = (s) => s && ({ ...s, jsonld_json: typeof s.jsonld_json === 'string' ? JSON.parse(s.jsonld_json) : s.jsonld_json });

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', ndash: '–', mdash: '—', middot: '·', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const plain = (s) => decode(String(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
async function main() {
  mkdirSync(SHOTS, { recursive: true });
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--config', 'admin-app/vite.config.ts'], { stdio: 'ignore' });
  execFileSync('node', ['scripts/build.mjs'], { stdio: 'ignore' });
  prepare();

  // ---------------- Load + idempotency ----------------
  seed('seeds/0002_consultation.sql');
  seed('seeds/0003_content.sql');
  const c1 = counts();
  seed('seeds/0002_consultation.sql');
  seed('seeds/0003_content.sql');
  const c2 = counts();
  check('idempotent', 'running both seeds a second time changes no record count', JSON.stringify(c1) === JSON.stringify(c2), JSON.stringify(Object.entries(c2).filter(([k, v]) => c1[k] !== v)));

  const expected = {
    profile: 1, about_cards: 4, social_links: 2, page_sections: 7, skill_categories: 5, skills: 47, experience: 2,
    experience_sections: 3, experience_items: 10, projects: 6, project_highlights: 12, case_studies: 11, case_study_media: 3,
    consultation_services: 2, consultation_prices: 98, media: 5, seo_metadata: 12, education: 0, certifications: 0,
    content_revisions: 0, publication_history: 0, project_gallery: 0,
  };
  for (const [t, n] of Object.entries(expected)) check('counts', `${t}: ${n}`, c1[t] === n, `got ${c1[t]}`);
  const techJoins = D.experience.reduce((a, e) => a + e.technologies.length, 0) + D.projects.reduce((a, p) => a + p.technologies.length, 0) + D['case-studies'].reduce((a, c) => a + c.technologies.length, 0);
  check('counts', `technology links: ${techJoins}`, c1.experience_technologies + c1.project_technologies + c1.case_study_technologies === techJoins, JSON.stringify([c1.experience_technologies, c1.project_technologies, c1.case_study_technologies]));
  check('counts', 'technologies are unique ignoring case', d1rows('SELECT COUNT(*) AS n FROM (SELECT lower(name) FROM technologies GROUP BY lower(name) HAVING COUNT(*) > 1)')[0].n === 0, '');

  // ---------------- Draft status, nothing published ----------------
  const pubRows = ['profile', 'page_sections', 'experience', 'projects', 'case_studies', 'consultation_services'].flatMap((t) => d1rows(`SELECT '${t}' AS t, status, published_revision_id AS p FROM ${t}`));
  check('status', `all ${pubRows.length} migrated items are drafts with no published revision`, pubRows.every((r) => r.status === 'draft' && r.p === null), JSON.stringify(pubRows.filter((r) => r.status !== 'draft' || r.p)));
  check('status', 'no publish revisions or publication history created', c1.content_revisions === 0 && c1.publication_history === 0, '');

  // ---------------- Original sources recoverable from D1 ----------------
  const src = d1rows("SELECT key, value_json FROM site_settings WHERE key LIKE 'migration.source.%'");
  check('sources', `${src.length} original source files stored (13 pages + js/main.js)`, src.length === 13, '');
  for (const r of src) {
    const f = r.key.replace('migration.source.', '');
    const v = JSON.parse(r.value_json);
    const back = gunzipSync(Buffer.from(v.data, 'base64'));
    const file = readOriginal(f);
    if (!back.equals(file) || v.sha256 !== sha(file)) check('sources', `${f} recoverable byte-for-byte`, false, '');
  }
  check('sources', 'every stored source restores byte-for-byte and matches its SHA-256', !results.some((x) => x.group === 'sources' && !x.ok), '');
  check('sources', 'completion marker present', d1rows("SELECT COUNT(*) n FROM site_settings WHERE key = 'migration.content.v1'")[0].n === 1, '');

  const server = startServer();
  let browser;
  try {
    await waitReady(server);

    // ---------------- Field-by-field: database (via API) vs extraction ----------------
    const get = async (p) => (await call(`/api/admin/content/${p}`)).json?.item;
    const docs = {};
    const compare = async (label, path, want, seo) => {
      const got = await get(path);
      docs[path] = got;
      const d = got ? diff(want, got) : ['not found'];
      if (seo) d.push(...diff(seoWant(seo), normSeo(got?.seo)).map((x) => `seo.${x}`));
      check('fields', label, d.length === 0, d.slice(0, 5).join(' | '));
    };
    const { seo: homeSeo, ...profileWant } = D.profile;
    await compare('profile, hero, About cards, social links, homepage SEO', 'profile/profile', profileWant, homeSeo);
    for (const [id, s] of Object.entries(D.sections)) await compare(`section: ${id}`, `sections/${id}`, s);
    await compare(`skills: ${D.skills.categories.length} groups, ${D.skills.categories.reduce((a, c) => a + c.skills.length, 0)} skills, in order`, 'skills/skills', D.skills);
    for (const e of D.experience) await compare(`experience: ${e.company} (${e.role_title})`, `experience/${e.id}`, e);
    for (const p of D.projects) await compare(`project: ${p.name} with ${p.highlights.length} labelled rows`, `projects/${p.id}`, p);
    for (const c of D['case-studies']) { const { seo, ...cw } = c; await compare(`case study: ${c.number_label ?? 'Decisionboard'} ${c.title}`, `case-studies/${c.id}`, cw, seo); }
    const media = (await call('/api/admin/media?per_page=100')).json?.items ?? [];
    for (const m of D.media) {
      const g = media.find((x) => x.id === m.id);
      const d = g ? diff({ legacy_path: m.legacy_path, mime_type: m.mime_type, width: m.width, height: m.height, size_bytes: m.size_bytes, alt_text: m.alt_text }, g) : ['missing'];
      check('fields', `media: ${m.legacy_path} (${m.mime_type}, ${m.width}×${m.height})`, d.length === 0, d.join(' | '));
    }

    // ---------------- Historical titles and positioning ----------------
    check('positioning', 'Digidarts role is "Marketing & Product Analyst"', docs['experience/exp-digidarts']?.role_title === 'Marketing & Product Analyst', '');
    check('positioning', 'DDA role keeps its historical title "Junior Software Developer"', docs['experience/exp-dda']?.role_title === 'Junior Software Developer', '');
    check('positioning', 'profile title "Marketing & Product Analyst", location Ghaziabad', docs['profile/profile']?.professional_title === 'Marketing & Product Analyst' && docs['profile/profile']?.location === 'Ghaziabad, India', '');
    const dbBody = docs['case-studies/cs-decisionboard']?.body_html ?? '';
    check('positioning', 'Decisionboard story keeps the historical "Role: Marketing Analytics Analyst"', /Marketing Analytics Analyst/.test(readFileSync('decisionboard-combined.html', 'utf8')) ? dbBody.includes('Marketing Analytics Analyst') : true, '');

    // ---------------- Case-study bodies: byte-exact against the files ----------------
    for (const c of D['case-studies']) {
      const file = readFileSync(`${c.slug}.html`, 'utf8');
      const got = docs[`case-studies/${c.id}`]?.body_html ?? '';
      const raw = c.layout === 'standalone'
        ? file.slice(file.indexOf('<div class="wrap">') + 18, file.indexOf('\n</div>\n\n\n\n  <script src="js/cursor.js">')).replace(/<!--[\s\S]*?-->/g, '')
        : file.slice(file.indexOf('<div class="cs-page-body">') + 26, file.indexOf('  <div class="cs-nav">'));
      check('bodies', `${c.slug}: body identical to the live file (surrounding whitespace${c.layout === 'standalone' ? ' and HTML comments' : ''} aside)`, got === raw.trim(), `${got.length} vs ${raw.length}`);
      const svgs = (raw.match(/<svg\b/g) ?? []).length;
      if (svgs) check('bodies', `${c.slug}: ${svgs} SVG diagram(s) kept`, (got.match(/<svg\b/g) ?? []).length === svgs, '');
    }
    const cs03 = docs['case-studies/cs-03'];
    const cs03File = readFileSync('case-study-03-alert-system.html', 'utf8');
    const styles = [...cs03File.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    check('bodies', 'case study 03: both page <style> blocks kept (stylesheet "none")', cs03?.stylesheet === 'none' && styles.every((s) => cs03.extra_css.includes(s)), '');

    // ---------------- Sanitiser and validator round trip ----------------
    // Saving every migrated document unchanged must be accepted and must not
    // alter a single field: the stored content is exactly what the editor keeps.
    const all = [['profile/profile'], ...Object.keys(D.sections).map((s) => [`sections/${s}`]), ['skills/skills'],
      ...D.experience.map((e) => [`experience/${e.id}`]), ...D.projects.map((p) => [`projects/${p.id}`]),
      ...D['case-studies'].map((c) => [`case-studies/${c.id}`]), ['consultation/consult-1on1-call'], ['consultation/consult-ai-idea-to-execution']];
    for (const [path] of all) {
      const before = await get(path);
      const r = await call(`/api/admin/content/${path}`, { method: 'PUT', body: { data: before, expected_updated_at: before.updated_at } });
      const after = await get(path);
      const changed = diff(before, after);
      check('round-trip', `${path}: saves unchanged (validator accepts, sanitiser removes nothing)`, r.status === 200 && Object.keys(r.json?.sanitized ?? {}).length === 0 && changed.length === 0,
        `${r.status} ${JSON.stringify(r.json?.error ?? r.json?.sanitized)?.slice(0, 300)} ${changed.slice(0, 3).join(' | ')}`);
    }

    // ---------------- Consultation: details and all regional prices ----------------
    const mainJs = readOriginal('js/main.js', 'utf8');
    const at = mainJs.indexOf('var PRICING = ') + 'var PRICING = '.length;
    const pricing = Function(`return (${mainJs.slice(at, mainJs.indexOf('};', at) + 1)});`)();
    const services = [await get('consultation/consult-1on1-call'), await get('consultation/consult-ai-idea-to-execution')];
    docs.consult1 = services[0]; docs.consult2 = services[1]; docs.consultSection = await get('sections/consultation');
    const html = readFileSync('index.html', 'utf8');
    check('consultation', 'both cards: titles, durations, availability, booking links as on the site', services.every((s) => html.includes(s.title) && html.includes(`/ ${s.duration_label}`) && html.includes(s.booking_url)), '');
    check('consultation', 'base price ₹500 on both cards', services.every((s) => s.base_currency === 'INR' && s.base_price === 500), '');
    const countries = Object.keys(pricing).filter((k) => k !== 'IN');
    let priceErr = [];
    services.forEach((s, si) => {
      if (s.prices.length !== countries.length) priceErr.push(`${s.slug}: ${s.prices.length} prices`);
      for (const cc of countries) {
        const p = pricing[cc]; const g = s.prices.find((x) => x.country_code === cc);
        const amount = si === 0 ? p.p1 : p.p2;
        if (!g || g.amount !== amount || g.currency_code !== p.code || g.currency_symbol !== p.symbol || g.locale !== p.locale) priceErr.push(`${cc}/${si + 1}`);
      }
    });
    check('consultation', `all ${countries.length} regional prices match js/main.js for both cards`, countries.length === 49 && priceErr.length === 0, priceErr.slice(0, 10).join(', '));

    // ---------------- Images and internal links ----------------
    const linkErrors = [];
    const indexIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const checkLink = (where, url) => {
      if (!url || /^(https?:|mailto:|tel:)/.test(url)) return;
      if (url.startsWith('#')) { if (!indexIds.has(url.slice(1))) linkErrors.push(`${where}: ${url}`); return; }
      const path = url.split('#')[0].split('?')[0];
      if (!existsSync(path) && !existsSync(`${path}.html`)) linkErrors.push(`${where}: ${url}`);
    };
    const scan = (where, s) => { for (const m of String(s ?? '').matchAll(/\s(?:href|src)="([^"]+)"/g)) checkLink(where, m[1]); };
    checkLink('hero button', docs['profile/profile'].hero_cta_href);
    for (const p of D.projects) { checkLink(`project ${p.name}`, docs[`projects/${p.id}`].cta_url); docs[`projects/${p.id}`].highlights.forEach((h) => scan(p.name, h.body_html)); }
    for (const c of D['case-studies']) scan(c.slug, docs[`case-studies/${c.id}`].body_html);
    for (const m of media) if (m.legacy_path && (!existsSync(m.legacy_path) || sha(readFileSync(m.legacy_path)) !== d1rows(`SELECT sha256 FROM media WHERE id = '${m.id}'`)[0].sha256)) linkErrors.push(`media ${m.legacy_path}`);
    for (const c of D['case-studies']) for (const x of c._nav ?? []) checkLink(`${c.slug} nav`, x.href);
    check('links', 'every image path and internal link in migrated content resolves', linkErrors.length === 0, linkErrors.join(', '));
    const refs = d1rows(`SELECT COUNT(*) n FROM case_study_media cm LEFT JOIN media m ON m.id = cm.media_id WHERE m.id IS NULL`)[0].n
      + d1rows(`SELECT COUNT(*) n FROM projects p LEFT JOIN case_studies c ON c.id = p.case_study_id WHERE p.case_study_id IS NOT NULL AND c.id IS NULL`)[0].n;
    check('links', 'all media and case-study references point to existing records', refs === 0, `${refs}`);
    check('links', 'Decisionboard project card linked to the Decisionboard story', docs['projects/proj-decisionboard'].case_study_id === 'cs-decisionboard', '');
    check('links', 'hero image is the existing images/hero-photo.png', docs['profile/profile'].hero_image_media_id === 'media-hero-photo' && docs['profile/profile'].seo.og_image_media_id === 'media-hero-photo', '');

    // ---------------- Ordering ----------------
    const lists = async (type) => (await call(`/api/admin/content/${type}?per_page=100`)).json.items;
    const projOrder = (await lists('projects')).map((p) => p.name);
    check('order', 'projects in page order (3 employment, then 3 freelance)', JSON.stringify(projOrder) === JSON.stringify(D.projects.map((p) => p.name)), projOrder.join(', '));
    const csOrder = (await lists('case-studies')).map((c) => c.number_label ?? 'DB');
    check('order', 'case studies 01–10, then the Decisionboard story', JSON.stringify(csOrder) === JSON.stringify(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', 'DB']), csOrder.join(','));
    check('order', 'Decisionboard story hidden from the Selected Work grid (as on the site)', docs['case-studies/cs-decisionboard'].show_in_work_grid === 0 && D['case-studies'].filter((c) => c.show_in_work_grid).length === 10, '');
    const expOrder = (await lists('experience')).map((e) => e.company);
    check('order', 'experience: Digidarts first, then DDA', JSON.stringify(expOrder) === JSON.stringify(['Digidarts Marketing Pvt. Ltd.', 'Delhi Development Authority']), expOrder.join(', '));

    // ---------------- SEO: every page's metadata ----------------
    const seoErr = [];
    for (const c of D['case-studies']) {
      const s = docs[`case-studies/${c.id}`].seo;
      const file = readFileSync(`${c.slug}.html`, 'utf8');
      const meta = (re) => decode(file.match(re)?.[1] ?? '');
      if (s.seo_title !== meta(/<title>([^<]*)<\/title>/)) seoErr.push(`${c.slug} title`);
      if (s.meta_description !== meta(/<meta name="description" content="([^"]*)"/)) seoErr.push(`${c.slug} description`);
      if (s.og_title !== meta(/<meta property="og:title" content="([^"]*)"/)) seoErr.push(`${c.slug} og:title`);
      if (s.canonical_url !== null) seoErr.push(`${c.slug} canonical override`);
      const ld = JSON.stringify(s.jsonld_json);
      if (ld.includes('.html') || !ld.includes(`${SITE}/${c.slug}"`)) seoErr.push(`${c.slug} JSON-LD URLs`);
      const fileLd = JSON.parse(file.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
      if (JSON.stringify(fileLd).split(`${SITE}/${c.slug}.html`).join(`${SITE}/${c.slug}`) !== ld) seoErr.push(`${c.slug} JSON-LD content`);
    }
    check('seo', 'case-study titles, descriptions and Open Graph match; JSON-LD identical except clean URLs', seoErr.length === 0, seoErr.join(', '));
    const hs = docs['profile/profile'].seo;
    check('seo', 'homepage SEO title, description, keywords, OG, Twitter and Person JSON-LD migrated', hs.seo_title === 'Jeet Thakur | Marketing & Product Analyst' && hs.meta_keywords?.startsWith('Jeet Thakur,') && hs.og_type === 'profile' && hs.twitter_card === 'summary' && hs.jsonld_json['@graph'][0]['@type'] === 'Person' && hs.robots_index === 1 && hs.robots_follow === 1, '');
    check('seo', 'exactly one JSON-LD block per page (12 pages)', c1.seo_metadata === 12 && d1rows('SELECT COUNT(*) n FROM seo_metadata WHERE jsonld_json IS NOT NULL')[0].n === 12, '');

    // ---------------- Text coverage: nothing silently dropped ----------------
    browser = await chromium.launch({ executablePath: CHROME, headless: true });
    const ctx = await browser.newContext({ javaScriptEnabled: false });
    await ctx.route('**/*', (r) => r.abort());
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    const texts = await page.evaluate(() => {
      const regions = ['#hero .hero-content', '#about', '#work .whdr', '#work .flip-grid', '.section-bridge', '#products', '#experience', '#consultation', '#contact .contact-left', '#contact .cform-note', 'footer > p'];
      const out = [];
      for (const sel of regions) for (const root of document.querySelectorAll(sel)) {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) { const t = w.currentNode.textContent.replace(/\s+/g, ' ').trim(); if (t) out.push(t); }
      }
      return out;
    });
    const corpus = plain(JSON.stringify(Object.values(docs)).replace(/\\"/g, '"').replace(/\\n/g, ' '));
    const TEMPLATE = /^(Click to reveal|Hover to preview|Overview|\d\d( \/ \d\d)?|₹|\/ \d+ (min|hr))$/;
    const missing = texts.filter((t) => !TEMPLATE.test(t) && !corpus.includes(t));
    check('coverage', `all ${texts.length} visible text fragments of the migrated homepage sections are in the database`, missing.length === 0, missing.slice(0, 8).join(' | '));
    const caseMissing = [];
    for (const c of D['case-studies'].filter((x) => x.layout === 'standard')) {
      await page.setContent(readFileSync(`${c.slug}.html`, 'utf8'), { waitUntil: 'domcontentloaded' });
      const head = await page.evaluate(() => [...document.querySelectorAll('.cs-page-header *')].filter((e) => !e.children.length).map((e) => e.textContent.trim()));
      for (const t of head) if (!/^\d\d \/$/.test(t) && !corpus.includes(t)) caseMissing.push(`${c.slug}: ${t}`);
    }
    check('coverage', 'all case-study page headers (number, title, summary, tags) are in the database', caseMissing.length === 0, caseMissing.join(' | '));
    await ctx.close();

    // ---------------- Dashboard shows the migrated content ----------------
    const tok = token({}, 3600);
    const actx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await actx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await actx.route((u) => u.href.startsWith(BASE), (r) => r.continue({ headers: { ...r.request().headers(), 'cf-access-jwt-assertion': tok } }));
    const ap = await actx.newPage();
    const errors = [];
    ap.on('pageerror', (e) => errors.push(e.message));
    ap.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await ap.goto(`${BASE}/admin`);
    await ap.locator('[data-testid="card-case_studies"] .card-num, [data-testid="card-case-studies"] .card-num').first().waitFor();
    await ap.screenshot({ path: `${SHOTS}/stage6-overview.png`, fullPage: true });
    await ap.goto(`${BASE}/admin/content/projects`);
    await ap.locator('.data-table tbody tr').nth(5).waitFor();
    check('dashboard', 'projects list shows the 6 migrated projects as drafts', await ap.locator('.data-table tbody tr').count() === 6 && await ap.locator('.data-table [data-status="draft"]').count() === 6, '');
    await ap.screenshot({ path: `${SHOTS}/stage6-projects.png`, fullPage: true });
    await ap.goto(`${BASE}/admin/content/case-studies/cs-03`);
    await ap.locator('[data-field="extra_css"]').waitFor();
    check('dashboard', 'case study 03 opens in the editor with its CSS and body', (await ap.inputValue('[data-field="body_html"]')).length > 4000 && (await ap.inputValue('[data-field="extra_css"]')).length > 30000, '');
    await ap.goto(`${BASE}/admin/content/projects/proj-idli-system`);
    await ap.locator('[data-field="highlights[0].body_html"]').waitFor();
    check('dashboard', 'IDLI card opens with its labelled rows', (await ap.inputValue('[data-field="highlights[0].body_html"]')).includes('<strong>Reapply for Mutation &amp; Conversion</strong>'), await ap.inputValue('[data-field="highlights[0].body_html"]'));
    await ap.screenshot({ path: `${SHOTS}/stage6-idli.png`, fullPage: true });
    await ap.goto(`${BASE}/admin/media`);
    await ap.locator('[data-testid="media-tile"]').nth(4).waitFor();
    const loaded = await ap.waitForFunction(() => [...document.querySelectorAll('[data-testid="media-tile"] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 8000 }).then(() => true, () => false);
    check('dashboard', 'media library shows the 5 existing site images and they load', loaded, '');
    await ap.screenshot({ path: `${SHOTS}/stage6-media.png`, fullPage: true });
    check('dashboard', 'no JavaScript errors', errors.length === 0, errors.join(' | '));
    await actx.close();

    // ---------------- The three validator adjustments stay narrow ----------------
    const sec = await get('sections/contact');
    const tryHeading = async (heading_html) => {
      const cur = await get('sections/contact');
      const r = await call('/api/admin/content/sections/contact', { method: 'PUT', body: { data: { ...cur, heading_html }, expected_updated_at: cur.updated_at } });
      return { r, html: (await get('sections/contact')).heading_html };
    };
    let t = await tryHeading('A<br><span style="color:var(--ac3)">b</span>');
    check('security', 'heading: a theme-colour span is kept', t.html === 'A<br><span style="color:var(--ac3)">b</span>', t.html);
    t = await tryHeading('A<span style="color:red;background:url(https://evil.example/x)">b</span>');
    check('security', 'heading: any other style on a span is removed', t.html === 'A<span>b</span>' && Object.keys(t.r.json.sanitized).length === 1, t.html);
    t = await tryHeading('<em style="color:var(--ac)">b</em>');
    check('security', 'heading: colour style only allowed on <span>', t.html === '<em>b</em>', t.html);
    t = await tryHeading('<span style="color:var(--ac)" onclick="x()">b</span>');
    check('security', 'heading: event handlers still removed', t.html === '<span style="color:var(--ac)">b</span>', t.html);
    const cur = await get('sections/contact');
    await call('/api/admin/content/sections/contact', { method: 'PUT', body: { data: { ...cur, heading_html: sec.heading_html }, expected_updated_at: cur.updated_at } });
    const cssCase = async (extra_css) => (await call('/api/admin/content/case-studies', { method: 'POST', body: { data: { slug: `css-test-${Math.random().toString(36).slice(2, 8)}`, title: 'CSS test', body_html: '<p>x</p>', layout: 'standard', stylesheet: 'none', extra_css } } })).status;
    check('security', 'CSS: data:image background accepted', await cssCase('a{background:url("data:image/svg+xml,%3Csvg%3E%3C/svg%3E")}') === 201, '');
    check('security', 'CSS: scroll-behavior accepted', await cssCase('html{scroll-behavior:smooth}') === 201, '');
    check('security', 'CSS: IE behavior: still rejected', await cssCase('a{behavior:url(#x)}') === 422, '');
    check('security', 'CSS: data:text/html url rejected', await cssCase('a{background:url("data:text/html,<script>alert(1)</script>")}') === 422, '');
    check('security', 'CSS: external url() still rejected', await cssCase('a{background:url(https://evil.example/x.png)}') === 422, '');
    check('security', 'CSS: data:image smuggling a closing </style> rejected', await cssCase('a{background:url("data:image/png,</style><script>x</script>")}') === 422, '');
    check('security', 'CSS: @import still rejected', await cssCase('@import url("data:image/png,x");') === 422, '');
    check('security', 'rich HTML: <h1> kept, <script> inside it removed', await (async () => {
      const r = await call('/api/admin/content/case-studies', { method: 'POST', body: { data: { slug: 'h1-test', title: 'H1 test', body_html: '<h1 class="hero-title" onclick="x()">Hi<script>alert(1)</script></h1>', layout: 'standard', stylesheet: 'none' } } });
      return r.status === 201 && r.json.item.body_html === '<h1 class="hero-title">Hi</h1>';
    })(), '');

    // ---------------- Rerun after an edit keeps the edit ----------------
    const p = await get('projects/proj-geardrift');
    await call('/api/admin/content/projects/proj-geardrift', { method: 'PUT', body: { data: { ...p, badge_label: 'Edited' }, expected_updated_at: p.updated_at } });
    seed('seeds/0003_content.sql');
    const p2 = await get('projects/proj-geardrift');
    check('idempotent', 'rerunning the seed after an edit keeps the edit and adds nothing', p2.badge_label === 'Edited' && JSON.stringify(counts().projects) === String(c1.projects) && d1rows('SELECT COUNT(*) n FROM project_highlights')[0].n === c1.project_highlights, '');

    // ---------------- Public site unchanged ----------------
    for (const f of ['index.html', 'case-study-04-master-decision-board.html', 'decisionboard-combined.html']) {
      const res = await fetch(`${BASE}/${f === 'index.html' ? '' : f.replace(/\.html$/, '')}`);
      const body = await res.text();
      check('public', `${f} still served byte-for-byte from the static file`, res.status === 200 && body === readFileSync(f, 'utf8'), `${res.status}`);
    }
  } catch (e) {
    console.error(e);
    check('harness', 'test run completed without crashing', false, e.message);
  } finally {
    await browser?.close();
    server.kill();
    const errs = server.getLog().split(/\n/).filter((l) => /\] Error|D1_ERROR/.test(l));
    if (errs.length) console.log(`\nserver errors:\n${errs.slice(0, 10).join('\n')}`);
    cleanup();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main();
