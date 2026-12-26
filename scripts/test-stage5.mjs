// Stage 5: admin dashboard end-to-end tests in headless Chrome against the
// protected API (real Workers runtime, local D1 + R2), plus media API security.
// Usage: node scripts/test-stage5.mjs [screenshotDir]
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import zlib from 'node:zlib';
import { chromium } from 'playwright-core';
import { BASE, call, cleanup, d1, d1rows, makeChecker, prepare, startServer, token, waitReady } from './lib/harness.mjs';

const SHOTS = process.argv[2] ?? 'scripts/.screens';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const { results, check } = makeChecker();

// Poll until fn() resolves truthy (UI saves are asynchronous).
async function until(fn, ms = 8000) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 150)); } return v; }

// ---------------------------------------------------------------------------
function png(w, h, rgb = [232, 160, 69]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function fixtures() {
  execFileSync('node', ['scripts/seed-consultation.mjs'], { stdio: 'ignore' });
  execFileSync('node', ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'portfolio-cms', '--local', '--file', 'seeds/0002_consultation.sql'], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  d1(`INSERT INTO profile (id, full_name, professional_title, hero_headline_html, hero_intro, location) VALUES ('profile', 'Jeet Thakur', 'Marketing & Product Analyst', 'I build<br/><span class="dm">the systems</span>', 'Intro text', 'Ghaziabad, India');
      INSERT INTO about_cards (id, question, answer, sort_order) VALUES ('qa1', 'Where does that edge come from?', 'Answer one', 0);
      INSERT INTO page_sections (id, eyebrow, heading_html) VALUES ('about', 'The mind behind the work', 'Built to find<br/><em>the real story.</em>'), ('work', 'Selected Work', 'Ten problems.'), ('products', 'Products Worked On', 'Built end-to-end.'), ('experience', 'Where it was built', 'The roles that'), ('contact', 'Let''s Connect', 'Let''s find'), ('skills', 'Skills', NULL);
      INSERT INTO skill_categories (id, name, sort_order) VALUES ('cat1', 'Data Analysis and Business Intelligence', 0);
      INSERT INTO skills (id, category_id, name, sort_order) VALUES ('s1', 'cat1', 'SQL', 0), ('s2', 'cat1', 'Advanced Excel', 1);`);
}

// ---------------------------------------------------------------------------
async function apiMediaTests() {
  const form = (buf, name, extra = {}) => {
    const f = new FormData();
    f.set('file', new Blob([buf]), name);
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };
  let r = await call('/api/admin/media', { method: 'POST', form: form(png(2, 2), 'a.png'), auth: false });
  check('media-api', 'upload without sign-in → 401', r.status === 401, r.text);
  r = await call('/api/admin/media', { method: 'POST', form: form(png(2, 2), 'a.png'), origin: 'https://evil.example' });
  check('media-api', 'cross-site upload → 403', r.status === 403, r.text);
  r = await call('/api/admin/media', { method: 'POST', form: form(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'x.svg') });
  check('media-api', 'SVG upload rejected → 415', r.status === 415, r.text);
  r = await call('/api/admin/media', { method: 'POST', form: form(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]), 'evil.png') });
  check('media-api', 'Windows executable renamed .png rejected → 415', r.status === 415, r.text);
  r = await call('/api/admin/media', { method: 'POST', form: form(Buffer.from('<html><script>alert(1)</script></html>'), 'page.jpg') });
  check('media-api', 'HTML disguised as .jpg rejected → 415', r.status === 415, r.text);
  r = await call('/api/admin/media', { method: 'POST', form: form(Buffer.concat([png(2, 2), Buffer.alloc(5.2 * 1024 * 1024)]), 'big.png') });
  check('media-api', 'file over 5 MB rejected → 413', r.status === 413, `${r.status}`);
  r = await call('/api/admin/media', { method: 'POST', body: { file: 'x' } });
  check('media-api', 'JSON instead of multipart → 415', r.status === 415, r.text);
  r = await call('/api/admin/media', { method: 'POST', form: form(png(3, 2), 'ok.png', { alt_text: 'Orange square' }) });
  check('media-api', 'valid PNG upload → 201 with dimensions', r.status === 201 && r.json?.item?.width === 3 && r.json?.item?.height === 2, r.text);
  const mid = r.json?.item?.id;
  r = await call(`/api/admin/media/${mid}/file`, { auth: false });
  check('media-api', 'file download requires sign-in', r.status === 401, `${r.status}`);
  r = await call(`/api/admin/media/${mid}/file`);
  check('media-api', 'file served to admin with sandbox CSP', r.status === 200 && /sandbox/.test(r.headers.get('content-security-policy') ?? ''), `${r.status} ${r.headers.get('content-security-policy')}`);
  r = await call(`/api/admin/media/${mid}`, { method: 'PATCH', body: { alt_text: 'x' } });
  check('media-api', 'alt-text edit without expected_updated_at → 428', r.status === 428, r.text);

  // Live usage: simulate a published snapshot that shows this image.
  d1(`INSERT INTO content_revisions (id, entity_type, entity_id, revision_number, kind, snapshot_json, content_hash, created_by)
      VALUES ('rev-live', 'section', 'about', 1, 'publish', '{"img":"${mid}"}', 'h', 'test');
      UPDATE page_sections SET status = 'published', published_revision_id = 'rev-live', published_at = '2026-01-01T00:00:00.000Z' WHERE id = 'about';`);
  r = await call(`/api/admin/media/${mid}/file`, { method: 'PUT', form: form(png(4, 4), 'new.png') });
  check('media-api', 'replacing a live image needs confirmation → 409', r.status === 409 && r.json?.error?.code === 'confirmation_required', r.text);
  r = await call(`/api/admin/media/${mid}/file`, { method: 'PUT', form: form(Buffer.from('%PDF-1.4 test'), 'doc.pdf', { confirm_live_replace: 'yes' }) });
  check('media-api', 'cannot replace an image with a PDF → 422', r.status === 422, r.text);
  r = await call(`/api/admin/media/${mid}/file`, { method: 'PUT', form: form(png(4, 4), 'new.png', { confirm_live_replace: 'yes' }) });
  check('media-api', 'confirmed live replace → 200, same id, new dimensions', r.status === 200 && r.json?.item?.id === mid && r.json?.item?.width === 4, r.text);
  r = await call(`/api/admin/media/${mid}`, { method: 'DELETE', body: { confirm: true } });
  check('media-api', 'deleting a file used on the live site → 409 in_use', r.status === 409 && r.json?.error?.code === 'in_use', r.text);
  d1("UPDATE page_sections SET status = 'draft', published_revision_id = NULL, published_at = NULL WHERE id = 'about'; DELETE FROM content_revisions WHERE id = 'rev-live';");
  r = await call(`/api/admin/media/${mid}`, { method: 'DELETE', body: {} });
  check('media-api', 'delete without confirmation → 422', r.status === 422, r.text);
  r = await call(`/api/admin/media/${mid}`, { method: 'DELETE', body: { confirm: true } });
  check('media-api', 'unused file deleted → 200', r.status === 200, r.text);
  r = await call(`/api/admin/media/${mid}`);
  check('media-api', 'deleted file gone', r.status === 404, r.text);

  r = await call('/api/admin/schema', { auth: false });
  check('schema', 'schema endpoint requires sign-in', r.status === 401, `${r.status}`);
  r = await call('/api/admin/schema');
  check('schema', 'schema lists all 9 content types', r.status === 200 && r.json?.resources?.length === 9, r.text.slice(0, 200));
  r = await call('/api/admin/content/projects?sort=name;DROP TABLE projects&dir=desc');
  check('sqli', 'unknown sort column ignored safely', r.status === 200, r.text);
  r = await call('/api/admin/media?sort=id;DROP TABLE media');
  check('sqli', 'media sort injection ignored safely', r.status === 200, r.text);
}

// ---------------------------------------------------------------------------
async function ui(browser) {
  const consoleErrors = [];
  const tok = token({}, 7200);
  const newCtx = async (viewport = { width: 1440, height: 900 }, withAuth = true) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    if (withAuth) {
      await ctx.route((u) => u.href.startsWith(BASE), (r) => r.continue({ headers: { ...r.request().headers(), 'cf-access-jwt-assertion': tok } }));
    }
    return ctx;
  };
  const watch = (page) => {
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
  };
  const settled = (page) => page.waitForFunction(() => document.querySelector('[data-testid="save"]')?.disabled === true, null, { timeout: 8000 }).then(() => true, () => false);
  const toast = (page, text) => page.locator('.toast', { hasText: text }).first().waitFor({ timeout: 8000 }).then(() => true, () => false);

  // ---------------- Unauthenticated ----------------
  {
    const ctx = await newCtx(undefined, false);
    const page = await ctx.newPage();
    const res = await page.goto(`${BASE}/admin`);
    check('ui-auth', '/admin without sign-in shows 401 page, no app', res.status() === 401 && (await page.locator('#root').count()) === 0 && (await page.textContent('body')).includes('Sign-in required'), `${res.status()}`);
    const asset = await page.request.get(`${BASE}/admin/assets/does-not-matter.js`);
    check('ui-auth', 'admin JS bundle not served without sign-in', asset.status() === 401, `${asset.status()}`);
    await ctx.close();
  }

  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);

  // ---------------- Overview ----------------
  await page.goto(`${BASE}/admin`);
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  check('overview', 'overview loads with content cards', await page.locator('[data-testid="card-consultation"] .card-num').textContent() === '2', await page.locator('[data-testid="card-consultation"]').textContent());
  check('overview', 'states that visitor numbers are not tracked', (await page.textContent('main')).includes('Visitor numbers are not tracked'), '');
  await page.screenshot({ path: `${SHOTS}/desktop-overview.png`, fullPage: true });

  // ---------------- Profile ----------------
  await page.getByRole('link', { name: 'Profile', exact: true }).click();
  await page.waitForURL(/\/admin\/content\/profile\/profile$/);
  check('profile', 'profile editor loads seeded values', await page.inputValue('[data-field="full_name"]') === 'Jeet Thakur', await page.inputValue('[data-field="full_name"]'));
  check('profile', 'About cards listed', await page.inputValue('[data-field="about_cards[0].question"]') === 'Where does that edge come from?', '');
  check('profile', 'Save is disabled until something changes', await page.isDisabled('[data-testid="save"]'), '');

  // Homepage noindex guard
  await page.uncheck('[data-field="seo.robots_index"]');
  check('seo', 'unticking homepage indexing shows a warning', await page.locator('.banner', { hasText: 'Indexing is off for the homepage' }).isVisible(), '');
  await page.click('[data-testid="save"]');
  await page.getByRole('dialog').waitFor();
  check('seo', 'saving asks for the typed phrase', await page.locator('[data-testid="confirm-phrase"]').isVisible() && await page.isDisabled('[data-testid="confirm-ok"]'), '');
  await page.getByRole('button', { name: 'Cancel' }).click();
  let api = await call('/api/admin/content/profile/profile');
  check('seo', 'cancelled: homepage still indexable', !api.json.item.seo || api.json.item.seo.robots_index === 1, JSON.stringify(api.json.item.seo));
  await page.click('[data-testid="save"]');
  await page.fill('[data-testid="confirm-phrase"]', 'NOINDEX HOMEPAGE');
  await page.click('[data-testid="confirm-ok"]');
  check('seo', 'confirmed save succeeds', await toast(page, 'Draft saved'), '');
  api = await call('/api/admin/content/profile/profile');
  check('seo', 'noindex stored in draft only', api.json.item.seo?.robots_index === 0 && api.json.item.status === 'draft', JSON.stringify(api.json.item.seo));
  await page.check('[data-field="seo.robots_index"]');
  await page.click('[data-testid="save"]');
  check('seo', 'restoring indexing needs no confirmation', await toast(page, 'Draft saved') && (await call('/api/admin/content/profile/profile')).json.item.seo.robots_index === 1, '');

  // ---------------- Projects: create, validate, conflict ----------------
  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await page.getByText('No projects yet.').waitFor();
  check('projects', 'empty state shown', true);
  await page.getByRole('link', { name: '+ New project' }).click();
  await page.fill('[data-field="slug"]', 'geardrift-test');
  await page.fill('[data-field="name"]', 'GearDrift Test');
  await page.selectOption('[data-field="project_group"]', 'freelance');
  await page.fill('[data-field="category_label"]', 'Freelance Client · Custom Platform Build');
  await page.fill('[data-field="description"]', 'Designed and developed a custom blogging platform.');
  await page.fill('[data-field="cta_url"]', 'javascript:alert(1)');
  await page.fill('[data-field="technologies-input"]', 'React');
  await page.press('[data-field="technologies-input"]', 'Enter');
  await page.fill('[data-field="technologies-input"]', 'Supabase');
  await page.press('[data-field="technologies-input"]', 'Enter');
  await page.getByRole('button', { name: '+ Add row' }).click();
  await page.fill('[data-field="highlights[0].label"]', 'Scope');
  await page.fill('[data-field="highlights[0].body_html"]', 'React + Vite <strong>frontend</strong><img src=x onerror=alert(1)>');
  await page.click('[data-testid="save"]');
  await page.locator('[data-testid="error-summary"]').waitFor();
  check('validation', 'javascript: link → error summary and field marked invalid', await page.locator('[data-field="cta_url"][aria-invalid="true"]').count() === 1, '');
  check('validation', 'still on the "new" page (nothing created)', page.url().endsWith('/content/projects/new'), page.url());
  await page.fill('[data-field="cta_url"]', 'https://geardrifft.com/');
  await page.click('[data-testid="save"]');
  await page.waitForURL(/\/content\/projects\/[0-9A-Z]{26}$/);
  const pid = page.url().split('/').pop();
  await page.waitForFunction(() => { const el = document.querySelector('[data-field="highlights[0].body_html"]'); return el && !el.value.includes('<img'); });
  check('projects', 'created as Draft', await page.locator('.page-head [data-status="draft"]').isVisible(), '');
  check('xss', 'sanitiser notice shown for removed markup', await page.locator('[data-testid="sanitized-notice"]').isVisible(), '');
  check('xss', 'saved highlight keeps safe markup only', await page.inputValue('[data-field="highlights[0].body_html"]') === 'React + Vite <strong>frontend</strong>', await page.inputValue('[data-field="highlights[0].body_html"]'));
  api = await call(`/api/admin/content/projects/${pid}`);
  check('projects', 'technologies saved in order', JSON.stringify(api.json.item.technologies) === '["React","Supabase"]', JSON.stringify(api.json.item.technologies));

  // Someone else saves in the meantime → conflict
  await call(`/api/admin/content/projects/${pid}`, { method: 'PUT', body: { data: { ...api.json.item, name: 'GearDrift (edited elsewhere)' }, expected_updated_at: api.json.item.updated_at } });
  await page.fill('[data-field="description"]', 'My local edit.');
  await page.click('[data-testid="save"]');
  await page.locator('.banner', { hasText: 'changed in another tab' }).waitFor();
  check('concurrency', 'stale save blocked with conflict banner', true);
  api = await call(`/api/admin/content/projects/${pid}`);
  check('concurrency', 'other session’s edit not overwritten', api.json.item.name === 'GearDrift (edited elsewhere)' && api.json.item.description !== 'My local edit.', api.json.item.description);
  await page.getByRole('button', { name: /Reload latest version/ }).click();
  await page.waitForFunction(() => (document.querySelector('[data-field="name"]'))?.value === 'GearDrift (edited elsewhere)');
  check('concurrency', 'reload brings in the latest version', true);
  await page.screenshot({ path: `${SHOTS}/desktop-project-editor.png`, fullPage: true });

  // List: search, filter, sort
  for (const n of ['Alpha Project', 'Zeta Project']) {
    await call('/api/admin/content/projects', { method: 'POST', body: { data: { slug: n.toLowerCase().replace(/ /g, '-'), name: n, project_group: 'employment', category_label: 'Digidarts', badge_style: 'default', description: 'x', layout: 'half', accent: 'none' } } });
  }
  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await page.locator('.data-table tbody tr').first().waitFor();
  check('list', 'list shows 3 projects', await page.locator('.data-table tbody tr').count() === 3, '');
  await page.fill('input[aria-label="Search"]', 'zeta');
  await page.waitForFunction(() => document.querySelectorAll('.data-table tbody tr').length === 1);
  check('list', 'search filters rows', (await page.locator('.data-table tbody tr').first().textContent()).includes('Zeta'), '');
  await page.fill('input[aria-label="Search"]', '');
  await page.waitForFunction(() => document.querySelectorAll('.data-table tbody tr').length === 3);
  await page.selectOption('select[aria-label="Filter by status"]', 'published');
  await page.getByText('Nothing matches these filters.').waitFor();
  check('list', 'status filter (published) → no rows', true);
  await page.selectOption('select[aria-label="Filter by status"]', '');
  await page.locator('.data-table tbody tr').first().waitFor();
  await page.getByRole('button', { name: /^Name/ }).click();
  await page.waitForFunction(() => document.querySelector('.data-table tbody tr td')?.textContent?.startsWith('Alpha'));
  await page.getByRole('button', { name: /^Name/ }).click();
  await page.waitForFunction(() => document.querySelector('.data-table tbody tr td')?.textContent?.startsWith('Zeta'));
  check('list', 'sorting by name works both ways', true);
  check('list', 'display order shown as a number, Featured as Yes/No', await page.locator('.data-table tbody tr').first().locator('td').filter({ hasText: /^0$/ }).count() === 1 && await page.locator('.data-table tbody tr').first().locator('td').filter({ hasText: /^No$/ }).count() === 1, await page.locator('.data-table tbody tr').first().textContent());
  check('list', 'every row shows a Draft status badge', await page.locator('.data-table [data-status="draft"]').count() === 3, '');

  // ---------------- Case study ----------------
  await page.getByRole('link', { name: 'Case studies', exact: true }).click();
  await page.getByRole('link', { name: '+ New case study' }).click();
  await page.fill('[data-field="slug"]', 'case-study-11-test');
  await page.fill('[data-field="title"]', 'A test case study');
  await page.fill('[data-field="body_html"]', '<div class="ebox"><div class="elbl">Problem</div><p onclick="x()">Text</p><script>alert(1)</script></div>');
  await page.fill('[data-field="technologies-input"]', 'Looker Studio');
  await page.press('[data-field="technologies-input"]', 'Enter');
  await page.uncheck('input[aria-label="Looker Studio on card"]');
  await page.fill('[data-field="seo.meta_description"]', 'Short');
  await page.click('[data-testid="save"]');
  await page.waitForURL(/\/content\/case-studies\/[0-9A-Z]{26}$/);
  const body = await page.inputValue('[data-field="body_html"]');
  check('case-studies', 'created; script and onclick stripped', !/script|onclick/.test(body) && body.includes('<div class="elbl">Problem</div>'), body);
  const csid = page.url().split('/').pop();
  api = await call(`/api/admin/content/case-studies/${csid}`);
  check('case-studies', 'technology card/page flags saved', api.json.item.technologies[0]?.show_on_card === 0 && api.json.item.technologies[0]?.show_on_page === 1, JSON.stringify(api.json.item.technologies));
  check('case-studies', 'SEO saved with the case study', api.json.item.seo?.meta_description === 'Short', JSON.stringify(api.json.item.seo));

  // ---------------- Skills ----------------
  await page.getByRole('link', { name: 'Skills', exact: true }).click();
  await page.waitForURL(/\/content\/skills\/skills$/);
  await page.getByRole('button', { name: '+ Add skill group' }).click();
  await page.fill('[data-field="categories[1].name"]', 'AI Tools');
  await page.locator('[data-child="categories[1].skills"]').getByRole('button', { name: '+ Add skill' }).click();
  await page.fill('[data-field="categories[1].skills[0].name"]', 'Claude Code');
  await page.locator('[data-child="categories[0].skills"] [aria-label="Move down"]').first().click();
  await page.click('[data-testid="save"]');
  check('skills', 'saved', await toast(page, 'Draft saved'), '');
  api = await call('/api/admin/content/skills/skills');
  check('skills', 'new group and reordered skills stored', api.json.item.categories.length === 2 && api.json.item.categories[0].skills[0].name === 'Advanced Excel' && api.json.item.categories[1].skills[0].name === 'Claude Code', JSON.stringify(api.json.item.categories));

  // ---------------- Experience ----------------
  await page.getByRole('link', { name: 'Experience', exact: true }).click();
  await page.getByRole('link', { name: '+ New role' }).click();
  await page.fill('[data-field="company"]', 'Delhi Development Authority');
  await page.fill('[data-field="role_title"]', 'Junior Software Developer');
  await page.fill('[data-field="start_date"]', '2022');
  await page.fill('[data-field="end_date"]', '2021');
  await page.getByRole('button', { name: '+ Add group' }).click();
  await page.locator('[data-child="sections[0].items"]').getByRole('button', { name: '+ Add bullet point' }).click();
  await page.fill('[data-field="sections[0].items[0].text"]', 'Integrated payment gateways for Axis Bank, Yes Bank and ICICI Bank.');
  await page.click('[data-testid="save"]');
  await page.locator('[data-field="end_date"][aria-invalid="true"]').waitFor();
  check('experience', 'end date before start date → field error', (await page.textContent('.has-error .field-error')).includes('before the start'), '');
  await page.fill('[data-field="start_date"]', '2021');
  await page.fill('[data-field="end_date"]', '2022');
  await page.click('[data-testid="save"]');
  await page.waitForURL(/\/content\/experience\/[0-9A-Z]{26}$/);
  const eid = page.url().split('/').pop();
  api = await call(`/api/admin/content/experience/${eid}`);
  check('experience', 'role with nested bullet points stored', api.json.item.sections[0].items[0].text.startsWith('Integrated payment') && api.json.item.role_title === 'Junior Software Developer', JSON.stringify(api.json.item.sections));

  // ---------------- Consultation ----------------
  await page.getByRole('link', { name: 'Consultation', exact: true }).click();
  await page.getByRole('link', { name: '1:1 Call Session' }).click();
  await page.locator('[data-child="prices"] tbody tr').first().waitFor();
  check('consultation', 'regional price table shows 49 rows', await page.locator('[data-child="prices"] tbody tr').count() === 49, '');
  check('consultation', 'base price ₹500 / 30 min', await page.inputValue('[data-field="base_price"]') === '500' && await page.inputValue('[data-field="duration_label"]') === '30 min', '');
  await page.screenshot({ path: `${SHOTS}/desktop-consultation.png`, fullPage: false });
  await page.fill('[data-field="base_price"]', '550');
  await page.click('[data-testid="save"]');
  const cid = page.url().split('/').pop();
  api = await until(async () => { const x = await call(`/api/admin/content/consultation/${cid}`); return x.json.item.base_price === 550 && x; });
  check('consultation', 'price change saved as draft', !!api, '');
  api ||= await call(`/api/admin/content/consultation/${cid}`);
  const us = api.json.item.prices.find((p) => p.country_code === 'US');
  check('consultation', 'base 550, still draft, all 49 regional prices intact (US $30)', api.json.item.base_price === 550 && api.json.item.status === 'draft' && api.json.item.prices.length === 49 && us.amount === 30, JSON.stringify({ b: api.json.item.base_price, n: api.json.item.prices.length, us }));
  await page.fill('[data-field="base_price"]', '500');
  await page.click('[data-testid="save"]');
  api = await until(async () => { const x = await call(`/api/admin/content/consultation/${cid}`); return x.json.item.base_price === 500 && x; }) || await call(`/api/admin/content/consultation/${cid}`);
  check('consultation', 'restored to ₹500', api.json.item.base_price === 500 && api.json.item.prices.length === 49, '');

  // ---------------- Education and certifications ----------------
  await page.getByRole('link', { name: 'Education', exact: true }).click();
  await page.getByRole('link', { name: '+ New education entry' }).click();
  await page.fill('[data-field="degree"]', 'Test degree');
  await page.fill('[data-field="institution"]', 'Test institution');
  await page.fill('[data-field="graduation_date"]', '2020-13');
  await page.click('[data-testid="save"]');
  await page.locator('[data-field="graduation_date"][aria-invalid="true"]').waitFor();
  check('education', 'invalid date → field error', true);
  await page.fill('[data-field="graduation_date"]', '2020-06');
  await page.click('[data-testid="save"]');
  await page.waitForURL(/\/content\/education\/[0-9A-Z]{26}$/);
  check('education', 'entry created as draft', await page.locator('.page-head [data-status="draft"]').waitFor().then(() => true, () => false), '');
  await page.getByRole('link', { name: 'Certifications', exact: true }).click();
  await page.getByRole('link', { name: '+ New certification' }).click();
  await page.fill('[data-field="name"]', 'Test certificate');
  await page.fill('[data-field="issuer"]', 'Test issuer');
  await page.fill('[data-field="credential_url"]', 'ftp://example.com/cert');
  await page.click('[data-testid="save"]');
  await page.locator('[data-field="credential_url"][aria-invalid="true"]').waitFor();
  check('certifications', 'non-http credential link → field error', true);
  await page.fill('[data-field="credential_url"]', 'https://example.com/cert');
  await page.click('[data-testid="save"]');
  await page.waitForURL(/\/content\/certifications\/[0-9A-Z]{26}$/);
  check('certifications', 'certification created', true);
  // Delete a draft from the editor
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.click('[data-testid="confirm-ok"]');
  await page.waitForURL(/\/content\/certifications$/);
  check('certifications', 'draft deleted after confirmation', await page.getByText('No certifications yet.').waitFor().then(() => true, () => false), '');

  // ---------------- Media ----------------
  await page.getByRole('link', { name: 'Media library', exact: true }).click();
  await page.setInputFiles('[data-testid="upload-file"]', { name: 'not-an-image.png', mimeType: 'image/png', buffer: Buffer.from('hello, I am text') });
  await page.click('[data-testid="upload-submit"]');
  await page.locator('[data-testid="upload-error"]').waitFor();
  check('media', 'fake image rejected with a clear message', (await page.textContent('[data-testid="upload-error"]')).includes('Only JPG'), await page.textContent('[data-testid="upload-error"]'));
  await page.setInputFiles('[data-testid="upload-file"]', { name: 'orange.png', mimeType: 'image/png', buffer: png(8, 6) });
  await page.fill('[data-testid="upload-alt"]', 'Orange test image');
  await page.click('[data-testid="upload-submit"]');
  await page.locator('.media-detail .kv', { hasText: '8×6' }).waitFor();
  check('media', 'upload appears with detected dimensions 8×6', true);
  check('media', 'thumbnail actually loads', await page.waitForFunction(() => { const img = document.querySelector('[data-testid="media-tile"] img'); return img && img.complete && img.naturalWidth === 8; }, null, { timeout: 8000 }).then(() => true, () => false), '');
  await page.fill('[data-testid="detail-alt"]', 'Orange square (edited)');
  await page.click('[data-testid="detail-save"]');
  check('media', 'alt text edited', await toast(page, 'Saved.'), '');
  await page.screenshot({ path: `${SHOTS}/desktop-media.png`, fullPage: true });
  const mediaId = (await call('/api/admin/media')).json.items[0].id;

  // Use it as the project thumbnail, then deletion is refused
  await page.goto(`${BASE}/admin/content/projects/${pid}`);
  await page.getByRole('button', { name: 'Choose image' }).first().click();
  await page.locator('.media-thumb').first().click();
  await page.click('[data-testid="save"]');
  await toast(page, 'Draft saved');
  api = await call(`/api/admin/content/projects/${pid}`);
  check('media', 'media picker sets the project thumbnail', api.json.item.thumbnail_media_id === mediaId, api.json.item.thumbnail_media_id);
  await page.getByRole('link', { name: 'Media library', exact: true }).click();
  await page.locator('[data-testid="media-tile"]').first().click();
  await page.locator('.usage', { hasText: 'project thumbnail' }).waitFor();
  check('media', 'usage shows where the file is used', true);
  await page.click('[data-testid="detail-delete"]');
  await page.click('[data-testid="confirm-ok"]');
  check('media', 'deleting a used file is refused', await toast(page, 'Still used by'), '');

  // ---------------- Enquiries ----------------
  const sendContact = (m) => fetch(`${BASE}/api/contact`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify(m) });
  await sendContact({ name: 'Recruiter One', email: 'r1@example.org', subject: 'Job Opportunity', message: 'Hello <b>bold</b> & <script>alert(1)</script>\nSecond line' });
  await sendContact({ name: 'Client Two', email: 'c2@example.org', subject: 'Freelance Project', message: 'Need a website.' });
  await sendContact({ name: 'Spam Bot', email: 'bot@example.org', message: 'buy now', botcheck: true });
  await page.goto(`${BASE}/admin/enquiries`);
  await page.locator('.data-table tbody tr').first().waitFor();
  check('enquiries', 'New tab lists 2 enquiries, spam hidden', await page.locator('.data-table tbody tr').count() === 2 && !(await page.textContent('.data-table')).includes('Spam Bot'), '');
  check('enquiries', 'sidebar shows unread count', (await page.locator('.nav-count').textContent()) === '2', await page.locator('.nav-count').textContent().catch(() => 'none'));
  await page.screenshot({ path: `${SHOTS}/desktop-enquiries.png`, fullPage: true });
  await page.getByRole('link', { name: 'Recruiter One' }).click();
  await page.locator('[data-testid="enquiry-message"]').waitFor();
  const msgHtml = await page.innerHTML('[data-testid="enquiry-message"]');
  check('xss', 'enquiry message shown as plain text (no HTML executed)', msgHtml.includes('&lt;b&gt;bold&lt;/b&gt;') && !msgHtml.includes('<b>') && !msgHtml.includes('<script'), msgHtml);
  check('enquiries', 'opening marks it read', (await page.textContent('[data-testid="enquiry-status"]')) === 'read', '');
  await page.click('[data-testid="archive"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="enquiry-status"]')?.textContent === 'archived');
  check('enquiries', 'archive', true);
  const enqId = page.url().split('/').pop();
  await page.click('[data-testid="delete-enquiry"]');
  check('enquiries', 'delete needs typed DELETE', await page.isDisabled('[data-testid="confirm-ok"]'), '');
  await page.fill('[data-testid="confirm-phrase"]', 'DELETE');
  await page.click('[data-testid="confirm-ok"]');
  await page.waitForURL(/\/admin\/enquiries$/);
  check('enquiries', 'enquiry permanently deleted', (await call(`/api/admin/enquiries/${enqId}`)).status === 404, '');
  await page.getByRole('tab', { name: 'Spam' }).click();
  await page.locator('.data-table', { hasText: 'Spam Bot' }).waitFor();
  check('enquiries', 'spam tab shows honeypot message', true);

  // ---------------- SEO and sections ----------------
  await page.getByRole('link', { name: 'SEO', exact: true }).click();
  await page.locator('.data-table tbody tr').first().waitFor();
  const seoText = await page.textContent('.data-table');
  check('seo', 'SEO page lists the homepage and case studies with checks', seoText.includes('Homepage') && seoText.includes('A test case study') && seoText.includes('description length'), seoText.slice(0, 200));
  await page.getByRole('link', { name: 'Homepage sections', exact: true }).click();
  await page.getByRole('link', { name: 'About' }).click();
  await page.fill('[data-field="eyebrow"]', 'The mind behind the work (edited)');
  await page.click('[data-testid="save"]');
  check('sections', 'section copy saved', await toast(page, 'Draft saved') && (await call('/api/admin/content/sections/about')).json.item.eyebrow.endsWith('(edited)'), '');

  // Unsaved-changes guard
  await page.fill('[data-field="eyebrow"]', 'Unsaved text');
  let dialogSeen = false;
  page.once('dialog', async (d) => { dialogSeen = true; await d.dismiss(); });
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  check('editor', 'leaving with unsaved changes asks first', dialogSeen && page.url().includes('/content/sections/about'), page.url());

  // ---------------- Session expiry ----------------
  await ctx.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  page.once('dialog', (d) => d.accept());
  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await page.getByRole('heading', { name: 'Session expired' }).waitFor();
  check('ui-auth', 'expired sign-in shows “Session expired” instead of data', true);
  await ctx.close();

  // ---------------- Mobile ----------------
  const mctx = await newCtx({ width: 390, height: 844 });
  const m = await mctx.newPage();
  watch(m);
  await m.goto(`${BASE}/admin`);
  await m.getByRole('heading', { name: 'Overview' }).waitFor();
  const navBox = await m.locator('.sidebar').boundingBox();
  check('mobile', 'sidebar hidden behind a menu button at 390px', (await m.isVisible('[data-testid="menu-btn"]')) && navBox.x + navBox.width <= 1, JSON.stringify(navBox));
  check('mobile', 'no horizontal scrolling on overview', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '');
  await m.screenshot({ path: `${SHOTS}/mobile-overview.png`, fullPage: true });
  await m.click('[data-testid="menu-btn"]');
  await m.waitForTimeout(300);
  check('mobile', 'menu opens', (await m.locator('.sidebar').boundingBox()).x >= 0, '');
  await m.screenshot({ path: `${SHOTS}/mobile-menu.png` });
  await m.getByRole('link', { name: 'Projects', exact: true }).click();
  await m.locator('.data-table tbody tr').first().waitFor();
  check('mobile', 'menu closes after navigating', (await m.locator('.sidebar').boundingBox()).x < 0, '');
  check('mobile', 'project list readable without horizontal scroll', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '');
  await m.screenshot({ path: `${SHOTS}/mobile-projects.png`, fullPage: true });
  await m.goto(`${BASE}/admin/content/consultation/${cid}`);
  await m.locator('[data-field="base_price"]').waitFor();
  check('mobile', 'editor usable at 390px (no page-level horizontal scroll)', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), await m.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((e) => e.tagName + '.' + e.className + ':' + Math.round(e.getBoundingClientRect().right)).join(' ')));
  await m.screenshot({ path: `${SHOTS}/mobile-consultation.png`, fullPage: false });
  await mctx.close();

  check('console', 'no JavaScript errors in the dashboard', consoleErrors.length === 0, consoleErrors.join(' | '));
}

// ---------------------------------------------------------------------------
async function main() {
  mkdirSync(SHOTS, { recursive: true });
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--config', 'admin-app/vite.config.ts'], { stdio: 'ignore' });
  execFileSync('node', ['scripts/build.mjs'], { stdio: 'ignore' });
  prepare();
  fixtures();
  const server = startServer();
  let browser;
  try {
    await waitReady(server);
    browser = await chromium.launch({ executablePath: CHROME, headless: true });
    await apiMediaTests();
    await ui(browser);
    // Public site untouched
    const home = await fetch(`${BASE}/`);
    const html = await home.text();
    check('public', 'public homepage still the static site', home.status === 200 && html.includes('I build<br/><span class="dm">the systems</span>'), `${home.status}`);
    check('public', 'no draft content leaks to the public homepage', !html.includes('GearDrift Test') && !html.includes('edited elsewhere'), '');
    const pub = await fetch(`${BASE}/api/admin/content/projects`);
    check('public', 'drafts not readable without sign-in', pub.status === 401, `${pub.status}`);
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
