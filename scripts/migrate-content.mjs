// Stage 6: migrate the approved static site into D1 drafts.
//
//   node scripts/migrate-content.mjs
//
// Reads index.html, the 10 case-study pages and decisionboard-combined.html
// (the approved live site) and writes:
//   seeds/0003_content.sql            idempotent seed (stable ids, ON CONFLICT DO NOTHING,
//                                      guarded by a completion marker)
//   seeds/0003_content.extract.json   the extracted documents, in the API's
//                                      document shape, used by the verification
//   seeds/0003_content.unmapped.json  everything that stays in the page templates
//                                      or does not fit the schema, with reasons
//
// Structured parts are read with Chrome's own HTML parser (scripts disabled).
// Case-study bodies are byte-exact slices of the source files.
// Everything is inserted as a DRAFT: nothing here publishes anything.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { readOriginal } from './lib/original.mjs';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SITE = 'https://jeetthakur.co.in';
const MARKER = 'migration.content.v1';
const sha = (s) => createHash('sha256').update(s).digest('hex');

const CASE_FILES = [
  'case-study-01-free-api-pipeline.html', 'case-study-02-ai-search-visibility.html', 'case-study-03-alert-system.html',
  'case-study-04-master-decision-board.html', 'case-study-05-funnelio-looker-studio.html',
  'case-study-06-product-spend-attribution.html', 'case-study-07-quality-lead-system.html',
  'case-study-08-weekly-to-monthly-reports.html', 'case-study-09-weekly-roas-automation.html',
  'case-study-10-dartboard-automation.html',
];
const SOURCES = ['index.html', ...CASE_FILES, 'decisionboard-combined.html', 'js/main.js'];

const unmapped = [];
const keep = (where, what, reason) => unmapped.push({ where, what, reason });

// ---------------------------------------------------------------------------
// DOM extraction (Chrome, JavaScript disabled, no network)
// ---------------------------------------------------------------------------
async function withPage(browser, html, fn) {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  await ctx.route('**/*', (r) => r.abort());
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'domcontentloaded' });
  try { return await fn(page); } finally { await ctx.close(); }
}

/** Runs in the page: helpers shared by the extractors. */
const HELPERS = `
  window.T = (el) => el ? el.textContent.replace(/\\s+/g, ' ').trim() : null;
  window.H = (el) => el ? el.innerHTML.trim() : null;
  window.Q = (s, r = document) => r.querySelector(s);
  window.QA = (s, r = document) => [...r.querySelectorAll(s)];
  window.META = (sel) => { const m = document.querySelector(sel); return m ? m.getAttribute('content') : null; };
  window.HEAD = () => ({
    title: T(Q('head > title')),
    description: META('meta[name="description"]'),
    keywords: META('meta[name="keywords"]'),
    robots: META('meta[name="robots"]'),
    canonical: Q('link[rel="canonical"]')?.getAttribute('href') ?? null,
    og_type: META('meta[property="og:type"]'),
    og_title: META('meta[property="og:title"]'),
    og_description: META('meta[property="og:description"]'),
    og_url: META('meta[property="og:url"]'),
    og_image: META('meta[property="og:image"]'),
    og_image_alt: META('meta[property="og:image:alt"]'),
    og_site_name: META('meta[property="og:site_name"]'),
    twitter_card: META('meta[name="twitter:card"]'),
    twitter_title: META('meta[name="twitter:title"]'),
    twitter_description: META('meta[name="twitter:description"]'),
    twitter_image: META('meta[name="twitter:image"]'),
    author: META('meta[name="author"]'),
    jsonld: QA('script[type="application/ld+json"]').map((s) => s.textContent),
  });
`;

async function extractHome(page) {
  await page.addScriptTag({ content: HELPERS }).catch(() => {});
  // addScriptTag does not run with JS disabled; evaluate instead.
  return page.evaluate(`(() => { ${HELPERS}
    const hero = Q('#hero');
    const about = Q('#about');
    const work = Q('#work');
    const products = Q('#products');
    const exp = Q('#experience');
    const consult = Q('#consultation');
    const contact = Q('#contact');
    const versionStyle = (el) => (el.getAttribute('style') || '').includes('--ac3') ? 'blue' : 'default';
    return {
      head: HEAD(),
      hero: {
        seo_summary: T(Q('.hero-content > p[style]', hero)),
        badge: T(Q('.hbadge', hero)),
        headline_html: H(Q('.htitle', hero)),
        intro: T(Q('.hsub', hero)),
        cta_label: T(Q('.hbtns a', hero)), cta_href: Q('.hbtns a', hero)?.getAttribute('href'),
        scroll_hint: T(Q('.scrollhint', hero)),
        image_src: Q('img.hero-photo', hero)?.getAttribute('src'), image_alt: Q('img.hero-photo', hero)?.getAttribute('alt'),
      },
      about: {
        eyebrow: T(Q('.agrid > div:first-child > .ey', about)),
        heading_html: H(Q('.agrid > div:first-child > .st', about)),
        lead: T(Q('.agrid > div:first-child > .sd', about)),
        cards: QA('.qa-card', about).map((c) => ({ num: T(Q('.qa-card-num', c)), question: T(Q('.qa-card-q', c)), answer: T(Q('.qa-card-a', c)), hint: T(Q('.qa-card-hint', c)) })),
        skills_eyebrow: T(Q('.agrid > div:last-child > .ey', about)),
        skills: QA('.ski', about).map((s) => ({ num: T(Q('.skinum', s)), name: T(Q('.skinm', s)), pills: QA('.pill', s).map(T) })),
      },
      work: {
        eyebrow: T(Q('.whdr .ey', work)), heading_html: H(Q('.whdr .st', work)), lead: T(Q('.whdr > p:not(.ey)', work)),
        cards: QA('.flip-card', work).map((c) => ({
          num: T(Q('.fc-num', c)), title: T(Q('.fc-title', c)), tags: QA('.fc-tag', c).map(T), hint: T(Q('.fc-hint', c)),
          back_label: T(Q('.fc-back-label', c)), overview: T(Q('.fc-overview', c)),
          cta_label: T(Q('.fc-link', c)), href: Q('.fc-link', c)?.getAttribute('href'), target: Q('.fc-link', c)?.getAttribute('target'),
        })),
      },
      bridge: T(Q('.section-bridge')),
      products: {
        eyebrow: T(Q(':scope > div > .reveal > .ey', products) || Q('.ey', products)),
        heading_html: H(Q('.st', products)), lead: T(Q('.sd', products)),
        items: QA('.prod-grid > *', products).map((el) => el.classList.contains('prod-type-divider')
          ? { divider: T(Q('.prod-type-label', el)) }
          : {
            org: T(Q('.prod-card-org', el)), title: T(Q('.prod-card-title', el)),
            badge: T(Q('.prod-card-badge', el)), badge_blue: Q('.prod-card-badge', el)?.classList.contains('blue') ?? false,
            desc: T(Q('.prod-card-desc', el)),
            wide: (el.getAttribute('style') || '').includes('grid-column:1/-1'),
            accent_blue: (el.getAttribute('style') || '').includes('border-color'),
            versions: QA('.prod-version', el).map((v) => ({ label: T(Q('.prod-version-tag', v)), body_html: H(Q('.prod-version-text', v)), style: versionStyle(Q('.prod-version-tag', v)) })),
            tags: QA('.prod-tag', el).map(T),
            cta_label: T(Q('.prod-cs-btn', el)), cta_url: Q('.prod-cs-btn', el)?.getAttribute('href'),
            stray_br: QA(':scope > br', el).length,
            footer_style: Q('.prod-card-footer', el)?.getAttribute('style') ?? null,
          }),
      },
      experience: {
        eyebrow: T(Q('.ey', exp)), heading_html: H(Q('.st', exp)),
        cards: QA('.exp-card', exp).map((c) => {
          const groups = []; let cur = null;
          for (const el of QA('.exp-card-desc > *', c)) {
            if (el.classList.contains('elbl')) { cur = { heading: T(el), items: [] }; groups.push(cur); }
            else if (el.classList.contains('olist')) { if (!cur) { cur = { heading: null, items: [] }; groups.push(cur); } cur.items.push(...QA('.oitem', el).map(T)); cur = null; }
          }
          return { period: T(Q('.exp-card-period', c)), badge: T(Q('.exp-card-badge', c)), company: T(Q('.exp-card-co', c)), role: T(Q('.exp-card-role', c)), groups, tags: QA('.exp-tag', c).map(T) };
        }),
      },
      consultation: { eyebrow: T(Q('.ey', consult)), heading_html: H(Q('.st', consult)), lead: T(Q('#consult-subtitle', consult)) },
      contact: {
        eyebrow: T(Q('.contact-left .ey', contact)), heading_html: H(Q('.contact-left .ctbig', contact)),
        paragraphs: QA('.contact-left .csub', contact).map(T), response_note: T(Q('.cform-note', contact)),
      },
      footer: {
        text: T(Q('footer > p')),
        social: QA('footer .footer-social a').map((a) => ({ label: a.getAttribute('aria-label'), url: a.getAttribute('href') })),
      },
      nav: QA('nav .nlinks a').map((a) => ({ label: T(a), href: a.getAttribute('href') })),
    };
  })()`);
}

async function extractCase(page) {
  return page.evaluate(`(() => { ${HELPERS}
    return {
      head: HEAD(),
      num: T(Q('.cs-page-header .cs-page-num')), title: T(Q('.cs-page-header .cs-page-title')),
      short: T(Q('.cs-page-header .cs-page-short')), tags: QA('.cs-page-header .cchip').map(T),
      styles: QA('head style').map((s) => s.textContent),
      stylesheets: QA('head link[rel="stylesheet"]').map((l) => l.getAttribute('href')).filter((h) => !h.startsWith('http')),
      nav: QA('.cs-nav a').map((a) => ({ label: T(a), href: a.getAttribute('href') })),
      images: QA('img').map((i) => ({ src: i.getAttribute('src'), alt: i.getAttribute('alt') })),
      inline_scripts: QA('body script:not([src])').length,
    };
  })()`);
}

// ---------------------------------------------------------------------------
// Raw slices (byte-exact)
// ---------------------------------------------------------------------------
function between(src, startMarker, endMarker, file) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a + startMarker.length);
  if (a < 0 || b < 0) throw new Error(`${file}: markers not found (${startMarker} … ${endMarker})`);
  return src.slice(a + startMarker.length, b);
}

/** Case-study body: the exact bytes after <div class="cs-page-body"> up to the
 *  prev/next navigation, INCLUDING the closing </div> tags before it. Pages 03
 *  and 04 nest those closers irregularly, so keeping the bytes is the only way
 *  to reproduce the live layout exactly. */
function caseBody(src, file) {
  const body = between(src, '<div class="cs-page-body">', '  <div class="cs-nav">', file);
  const opens = (body.match(/<div\b/g) ?? []).length;
  const closes = (body.match(/<\/div>/g) ?? []).length;
  return { body, netOpen: opens - closes };
}

// ---------------------------------------------------------------------------
// SQL helpers
// ---------------------------------------------------------------------------
const lit = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const stmts = [];
const guard = `WHERE NOT EXISTS (SELECT 1 FROM site_settings WHERE key = '${MARKER}')`;
function insert(table, row) {
  const cols = Object.keys(row);
  stmts.push(`INSERT INTO ${table} (${cols.join(', ')}) SELECT ${cols.map((c) => lit(row[c])).join(', ')} ${guard} ON CONFLICT DO NOTHING;`);
}
function insertTech(joinTable, fk, parentId, name, extra) {
  const cols = [fk, 'technology_id', ...Object.keys(extra)];
  stmts.push(`INSERT INTO ${joinTable} (${cols.join(', ')}) SELECT ${lit(parentId)}, id, ${Object.values(extra).map(lit).join(', ')} FROM technologies WHERE name = ${lit(name)} COLLATE NOCASE AND NOT EXISTS (SELECT 1 FROM site_settings WHERE key = '${MARKER}') ON CONFLICT DO NOTHING;`);
}

const slugify = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Approved spellings for tags that appear with different capitalisation (Stage 6 review).
const APPROVED_SPELLING = { 'semrush aio': 'Semrush AIO' };
const techSpelling = new Map(); // lower → stored spelling
const techUses = new Map();     // lower → Set of spellings with where
function tech(name, where) {
  const k = name.toLowerCase();
  if (!techSpelling.has(k)) {
    const stored = APPROVED_SPELLING[k] ?? name;
    techSpelling.set(k, stored);
    insert('technologies', { id: `tech-${slugify(stored) || sha(stored).slice(0, 8)}`, name: stored });
  }
  if (!techUses.has(k)) techUses.set(k, new Map());
  const m = techUses.get(k);
  if (!m.has(name)) m.set(name, []);
  m.get(name).push(where);
  return techSpelling.get(k);
}

// ---------------------------------------------------------------------------
async function main() {
  const src = Object.fromEntries(SOURCES.map((f) => [f, readOriginal(f, 'utf8')]));
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const home = await withPage(browser, src['index.html'], extractHome);
  const cases = {};
  for (const f of [...CASE_FILES, 'decisionboard-combined.html']) cases[f] = await withPage(browser, src[f], extractCase);
  await browser.close();

  const docs = { media: [], profile: null, sections: {}, skills: null, experience: [], projects: [], 'case-studies': [], site_settings: {} };

  // ---- Media: legacy files still served by the static site -----------------
  const imageInfo = (path) => {
    const buf = readFileSync(path);
    const out = { size: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
    if (buf.toString('ascii', 1, 4) === 'PNG') return { ...out, mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      // Walk JPEG segments to the first SOFn marker.
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { ...out, mime: 'image/jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
    throw new Error(`${path}: unsupported image type`);
  };
  const mediaAlt = {
    'images/hero-photo.png': home.hero.image_alt,
    'images/favicon.png': '',
  };
  for (const c of Object.values(cases)) for (const i of c.images) mediaAlt[i.src] ??= i.alt;
  const mediaId = (p) => `media-${p.replace(/^images\//, '').replace(/\.[a-z]+$/, '')}`;
  for (const p of Object.keys(mediaAlt).sort()) {
    const info = imageInfo(p);
    const row = {
      id: mediaId(p), r2_key: null, legacy_path: p, original_filename: p.split('/').pop(), mime_type: info.mime, kind: 'image',
      size_bytes: info.size, width: info.width, height: info.height, sha256: info.sha256, alt_text: mediaAlt[p] ?? '',
      description: p === 'images/favicon.png' ? 'Site favicon (used by the page templates).' : null, created_by: 'migration',
    };
    if (info.mime !== 'image/png' && p.endsWith('.png')) keep(p, `stored as ${info.mime}`, 'The file has a .png name but is a JPEG. Recorded with its real type; the file and its URL are unchanged.');
    insert('media', row);
    docs.media.push(row);
  }

  // ---- Profile, About cards, social links, home SEO ------------------------
  const h = home.hero;
  if (!h.badge?.includes(' · ')) throw new Error('hero badge format changed');
  const [badgeTitle, badgeLocation] = h.badge.split(' · ');
  const whatsapp = home.footer.social.find((s) => s.label === 'WhatsApp')?.url.match(/wa\.me\/(\d+)/)?.[1];
  const profile = {
    id: 'profile', full_name: 'Jeet Thakur', professional_title: badgeTitle, location: badgeLocation,
    hero_badge: h.badge, hero_headline_html: h.headline_html, hero_intro: h.intro,
    hero_cta_label: h.cta_label, hero_cta_href: h.cta_href, hero_scroll_hint: h.scroll_hint, seo_summary: h.seo_summary,
    hero_image_media_id: mediaId(h.image_src), hero_image_alt: h.image_alt,
    about_lead: home.about.lead, contact_email: null, whatsapp_number: whatsapp ? `+${whatsapp}` : null,
    contact_heading_html: null, contact_paragraphs: JSON.stringify(home.contact.paragraphs),
    contact_response_note: home.contact.response_note, footer_text: home.footer.text, status: 'draft',
  };
  insert('profile', profile);
  docs.profile = { ...profile, contact_paragraphs: home.contact.paragraphs, about_cards: [], social_links: [] };
  home.about.cards.forEach((c, i) => {
    const row = { id: `about-${i + 1}`, question: c.question, answer: c.answer, sort_order: i };
    insert('about_cards', row);
    docs.profile.about_cards.push({ id: row.id, question: c.question, answer: c.answer });
    const expectNum = `${String(i + 1).padStart(2, '0')} / ${String(home.about.cards.length).padStart(2, '0')}`;
    if (c.num !== expectNum) keep('About card', c.num, `Card number differs from the generated "${expectNum}".`);
  });
  home.footer.social.forEach((s, i) => {
    const platform = s.label.toLowerCase();
    const row = { id: `social-${platform}`, platform, label: s.label, url: s.url, show_in_footer: 1, sort_order: i };
    insert('social_links', row);
    docs.profile.social_links.push({ id: row.id, platform, label: s.label, url: s.url, show_in_footer: 1 });
  });

  const seoRow = (owner_type, owner_id, head, extra = {}) => {
    const jsonld = head.jsonld.length === 1 ? JSON.stringify(JSON.parse(head.jsonld[0])) : null;
    if (head.jsonld.length !== 1) keep(`${owner_type} ${owner_id}`, `${head.jsonld.length} JSON-LD blocks`, 'Expected exactly one.');
    return {
      id: `seo-${owner_type}-${owner_id}`, owner_type, owner_id,
      seo_title: head.title, meta_description: head.description, meta_keywords: head.keywords,
      canonical_url: null, og_type: head.og_type, og_title: head.og_title, og_description: head.og_description,
      og_image_media_id: null, og_image_alt: head.og_image_alt, twitter_card: head.twitter_card,
      twitter_title: head.twitter_title, twitter_description: head.twitter_description,
      robots_index: /noindex/.test(head.robots ?? '') ? 0 : 1, robots_follow: /nofollow/.test(head.robots ?? '') ? 0 : 1,
      jsonld_json: jsonld, ...extra,
    };
  };
  const homeSeo = seoRow('home', 'profile', home.head, { og_image_media_id: home.head.og_image === `${SITE}/${h.image_src}` ? mediaId(h.image_src) : null });
  if (home.head.canonical !== `${SITE}/`) keep('Homepage', home.head.canonical, 'Unexpected canonical URL.');
  insert('seo_metadata', homeSeo);
  docs.profile.seo = homeSeo;

  // ---- Homepage sections ---------------------------------------------------
  const section = (id, data) => {
    const row = { id, eyebrow: data.eyebrow ?? null, heading_html: data.heading_html ?? null, lead: data.lead ?? null,
      extra_json: data.extra ? JSON.stringify(data.extra) : null, is_visible: 1, status: 'draft' };
    insert('page_sections', row);
    docs.sections[id] = { ...row, extra_json: data.extra ?? null };
  };
  section('about', { eyebrow: home.about.eyebrow, heading_html: home.about.heading_html });
  section('work', { eyebrow: home.work.eyebrow, heading_html: home.work.heading_html, lead: home.work.lead });
  const dividers = home.products.items.filter((x) => x.divider).map((x) => x.divider);
  section('products', { eyebrow: home.products.eyebrow, heading_html: home.products.heading_html, lead: home.products.lead,
    extra: { bridge_text: home.bridge, group_labels: { employment: dividers[0], freelance: dividers[1] } } });
  section('experience', { eyebrow: home.experience.eyebrow, heading_html: home.experience.heading_html });
  section('contact', { eyebrow: home.contact.eyebrow, heading_html: home.contact.heading_html });
  // 'consultation' comes from seeds/0002_consultation.sql (prices from js/main.js).

  // ---- Skills ----------------------------------------------------------------
  section('skills', { eyebrow: home.about.skills_eyebrow });
  docs.skills = { ...docs.sections.skills, categories: [] };
  delete docs.sections.skills;
  home.about.skills.forEach((cat, i) => {
    const cid = `skillcat-${String(i + 1).padStart(2, '0')}`;
    insert('skill_categories', { id: cid, name: cat.name, sort_order: i });
    const c = { id: cid, name: cat.name, skills: [] };
    cat.pills.forEach((p, j) => {
      const sid = `${cid}-${String(j + 1).padStart(2, '0')}`;
      insert('skills', { id: sid, category_id: cid, name: p, sort_order: j });
      c.skills.push({ id: sid, name: p });
    });
    docs.skills.categories.push(c);
    if (cat.num !== String(i + 1).padStart(2, '0')) keep('Skills', cat.num, 'Group number differs from its position.');
  });

  // ---- Experience ------------------------------------------------------------
  home.experience.cards.forEach((c, i) => {
    const m = c.period.match(/^(\d{4}) to (Present|\d{4})$/);
    if (!m) throw new Error(`experience period not understood: ${c.period}`);
    const id = /Development Authority/.test(c.company) ? 'exp-dda' : `exp-${slugify(c.company.split(' ')[0])}`;
    const row = { id, company: c.company, role_title: c.role, location: null, start_date: m[1],
      end_date: m[2] === 'Present' ? null : m[2], is_current: m[2] === 'Present' ? 1 : 0,
      period_label: c.period, badge_label: c.badge, sort_order: i, status: 'draft' };
    insert('experience', row);
    const doc = { ...row, sections: [], technologies: [] };
    c.groups.forEach((g, gi) => {
      const sid = `${id}-s${gi + 1}`;
      insert('experience_sections', { id: sid, experience_id: id, heading: g.heading, sort_order: gi });
      const s = { id: sid, heading: g.heading, items: [] };
      g.items.forEach((t, ii) => {
        const iid = `${sid}-i${ii + 1}`;
        insert('experience_items', { id: iid, section_id: sid, kind: 'responsibility', text: t, sort_order: ii });
        s.items.push({ id: iid, kind: 'responsibility', text: t });
      });
      doc.sections.push(s);
    });
    c.tags.forEach((t, ti) => { const n = tech(t, `experience: ${c.company}`); insertTech('experience_technologies', 'experience_id', id, n, { sort_order: ti }); doc.technologies.push(n); });
    docs.experience.push(doc);
  });

  // ---- Case studies ------------------------------------------------------------
  const csIdBySlug = {};
  const homeCards = Object.fromEntries(home.work.cards.map((c) => [c.href, c]));
  const allCase = [...CASE_FILES, 'decisionboard-combined.html'];
  allCase.forEach((file, i) => {
    const c = cases[file];
    const slug = file.replace(/\.html$/, '');
    const standalone = file === 'decisionboard-combined.html';
    const id = standalone ? 'cs-decisionboard' : `cs-${c.num.replace(/\D/g, '')}`;
    csIdBySlug[slug] = id;
    let body; let layoutNote;
    if (standalone) {
      body = between(src[file], '<div class="wrap">', '\n</div>\n\n\n\n  <script src="js/cursor.js">', file);
      if (/<!--/.test(body)) keep(file, `${body.match(/<!--/g).length} HTML comments in the page body`, 'Invisible; removed because the sanitiser strips comments on every save.');
      body = body.replace(/<!--[\s\S]*?-->/g, '');
      layoutNote = 'standalone';
    } else {
      const b = caseBody(src[file], file);
      body = b.body;
      layoutNote = { netOpenDivs: b.netOpen };
    }
    const card = homeCards[file] ?? null;
    if (!standalone && !card) keep(file, 'homepage card', 'No flip card links to this page.');
    if (card && card.title !== c.title) keep(file, `card title "${card.title}"`, `Differs from page title "${c.title}"; the card shows the page title field.`);
    const sheet = c.stylesheets[0] ?? 'none';
    const row = {
      id, slug, number_label: standalone ? null : c.num.replace(/\s*\/\s*$/, ''), title: standalone ? JSON.parse(c.head.jsonld[0])['@graph'][0].headline : c.title,
      summary: standalone ? null : c.short, card_overview: card?.overview ?? null, card_cta_label: card?.cta_label ?? null,
      body_html: body.trim(), layout: standalone ? 'standalone' : 'standard', stylesheet: sheet,
      extra_css: c.styles.length ? c.styles.join('\n/* ---- */\n') : null,
      show_in_work_grid: standalone ? 0 : 1, hero_media_id: null, sort_order: standalone ? 100 : i, status: 'draft',
    };
    if (c.styles.length > 2) keep(file, `${c.styles.length} <style> blocks`, 'Joined into one.');
    insert('case_studies', row);
    const doc = { ...row, media: [], technologies: [], _layout: layoutNote, _nav: c.nav, _inline_scripts: c.inline_scripts };
    // technologies: page chips and homepage card tags, with order on each
    const names = [];
    const add = (n) => { const k = n.toLowerCase(); let t = names.find((x) => x.name.toLowerCase() === k); if (!t) { t = { name: n, show_on_card: 0, show_on_page: 0, card_order: 0, page_order: 0 }; names.push(t); } return t; };
    c.tags.forEach((t, k) => { const x = add(tech(t, `case study page ${c.num || file}`)); x.show_on_page = 1; x.page_order = k; });
    (card?.tags ?? []).forEach((t, k) => { const x = add(tech(t, `homepage card ${card.num}`)); x.show_on_card = 1; x.card_order = k; });
    names.forEach((t, k) => {
      if (!t.show_on_page) t.page_order = 1000 + k;
      insertTech('case_study_technologies', 'case_study_id', id, t.name, { show_on_card: t.show_on_card, show_on_page: t.show_on_page, card_order: t.card_order, page_order: t.page_order });
      doc.technologies.push(t);
    });
    c.images.forEach((img, k) => {
      insert('case_study_media', { case_study_id: id, media_id: mediaId(img.src), sort_order: k });
      doc.media.push({ media_id: mediaId(img.src) });
    });
    // SEO: clean canonical URLs (approved decision); JSON-LD urls follow.
    const seo = seoRow('case_study', id, c.head);
    const htmlUrl = `${SITE}/${file}`;
    const cleanUrl = `${SITE}/${slug}`;
    if (c.head.canonical !== htmlUrl) keep(file, `canonical ${c.head.canonical}`, 'Unexpected canonical URL.');
    if (seo.jsonld_json) seo.jsonld_json = seo.jsonld_json.split(htmlUrl).join(cleanUrl);
    insert('seo_metadata', seo);
    doc.seo = seo;
    docs['case-studies'].push(doc);
    if (c.inline_scripts) keep(file, `${c.inline_scripts} inline <script> (custom cursor)`, 'Same behaviour as js/cursor.js; stays in the page template.');
  });

  // ---- Projects -----------------------------------------------------------------
  let group = 'employment';
  let order = 0;
  for (const it of home.products.items) {
    if (it.divider) { group = it.divider === dividers[1] ? 'freelance' : 'employment'; continue; }
    const slug = slugify(it.title.replace(/\(.*?\)/g, ''));
    const id = `proj-${slug}`;
    const internal = it.cta_url && !/^https?:/.test(it.cta_url) ? it.cta_url.replace(/\.html$/, '') : null;
    const row = {
      id, slug, name: it.title, project_group: group, category_label: it.org, badge_label: it.badge,
      badge_style: it.badge_blue ? 'blue' : 'default', description: it.desc, layout: it.wide ? 'wide' : 'half',
      accent: it.accent_blue ? 'blue' : 'none', cta_label: it.cta_label, cta_url: it.cta_url,
      case_study_id: internal && csIdBySlug[internal] ? csIdBySlug[internal] : null, thumbnail_media_id: null,
      is_featured: 0, sort_order: order++, status: 'draft',
    };
    insert('projects', row);
    const doc = { ...row, highlights: [], gallery: [], technologies: [] };
    it.versions.forEach((v, k) => {
      const hid = `${id}-h${k + 1}`;
      insert('project_highlights', { id: hid, project_id: id, label: v.label, body_html: v.body_html, style: v.style, sort_order: k });
      doc.highlights.push({ id: hid, label: v.label, body_html: v.body_html, style: v.style });
    });
    it.tags.forEach((t, k) => { const n = tech(t, `project card ${it.title}`); insertTech('project_technologies', 'project_id', id, n, { sort_order: k }); doc.technologies.push(n); });
    if (it.stray_br) keep(`Project card ${it.title}`, `${it.stray_br} stray <br/> between the rows and the tags`, 'Unintended spacing. Removed (approved): not stored, and the Stage 8 card template does not add it.');
    if (it.footer_style) keep(`Project card ${it.title}`, `footer style="${it.footer_style}"`, 'Layout spacing for wide freelance cards; belongs to the template.');
    docs.projects.push(doc);
  }

  // ---- Template constants and in-page panels (not migrated, by decision) ---------
  keep('index.html', 'Navigation links and "Hire Me" buttons', 'Anchor navigation stays in the page template.');
  keep('index.html', 'Hidden in-page case-study panels (#cspage-0 … #cspage-9) and the Decisionboard panel (#prodCSPage)', 'Kept fixed in the template (approved).');
  keep('index.html', 'Contact form markup, labels, success/error messages', 'Contact form integration is not changed (approved).');
  keep('index.html', 'Fixed UI labels: "Click to reveal", "Hover to preview", "Overview", About card numbering, skill group numbering', 'Generated by the template from position.');
  keep('index.html', `<meta name="author">, og:site_name "${home.head.og_site_name}", twitter:image, og:url`, 'Site-wide constants / derived from other fields.');
  keep('case-study pages', 'Top bar, prev/next navigation ("← 03. Alert System…")', 'Generated from case-study order and titles at Stage 8; current labels recorded in the extract for comparison.');
  keep('All pages', 'HTML comments', 'Not visible; removed by the sanitiser.');
  keep('js/main.js', 'Geo-pricing table and applyPricing()', 'Prices migrated (0002). Since Stage 8, main.js shows the published prices from /api/consultation-pricing instead of its own table.');

  // ---- Original sources, recoverable from D1 -------------------------------------
  const sourcesRecord = {};
  for (const f of SOURCES) {
    const gz = gzipSync(Buffer.from(src[f], 'utf8'), { level: 9 }).toString('base64');
    sourcesRecord[f] = { sha256: sha(src[f]), bytes: Buffer.byteLength(src[f]) };
    insert('site_settings', { key: `migration.source.${f}`, value_json: JSON.stringify({ sha256: sha(src[f]), encoding: 'gzip+base64', data: gz }) });
  }
  insert('site_settings', { key: 'site.name', value_json: JSON.stringify(home.head.og_site_name) });
  docs.site_settings = { sources: sourcesRecord, site_name: home.head.og_site_name };

  // ---- Technology spelling collisions --------------------------------------------
  const collisions = [];
  for (const [, m] of techUses) if (m.size > 1) collisions.push(Object.fromEntries(m));
  for (const c of collisions) {
    const k = Object.keys(c)[0].toLowerCase();
    keep('Technologies', Object.keys(c).join(' / '), APPROVED_SPELLING[k]
      ? `Standardised to "${APPROVED_SPELLING[k]}" everywhere (approved), including ${Object.entries(c).filter(([n]) => n !== APPROVED_SPELLING[k]).flatMap(([, w]) => w).join(', ')}.`
      : `UNRESOLVED: same tag with different capitalisation: ${JSON.stringify(c)}.`);
    if (!APPROVED_SPELLING[k]) throw new Error(`Unresolved tag spelling: ${Object.keys(c).join(' / ')}`);
  }

  // Marker last: a rerun after a complete import changes nothing.
  stmts.push(`INSERT INTO site_settings (key, value_json) VALUES ('${MARKER}', ${lit(JSON.stringify({ sources: sourcesRecord }))}) ON CONFLICT DO NOTHING;`);

  const header = `-- Generated by scripts/migrate-content.mjs from the approved static site. Do not edit by hand.
-- Idempotent: stable ids + ON CONFLICT DO NOTHING (invalid rows still fail loudly), and every statement is skipped once
-- the '${MARKER}' marker exists. All content is inserted as DRAFT.
-- Requires migrations 0001 and 0002 (and seeds/0002_consultation.sql for the consultation cards).
`;
  writeFileSync('seeds/0003_content.sql', `${header}${stmts.join('\n')}\n`);
  writeFileSync('seeds/0003_content.extract.json', `${JSON.stringify({ home, cases, docs }, null, 1)}\n`);
  writeFileSync('seeds/0003_content.unmapped.json', `${JSON.stringify(unmapped, null, 1)}\n`);
  const longest = Math.max(...stmts.map((s) => Buffer.byteLength(s)));
  console.log(`${stmts.length} statements, longest ${longest} bytes; ${unmapped.length} unmapped notes; ${collisions.length} technology spelling collisions`);
  if (longest > 100000) throw new Error('A statement exceeds the D1 100 KB limit');
}

main().catch((e) => { console.error(e); process.exit(1); });
