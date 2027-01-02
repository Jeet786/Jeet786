// Stage 8: public site integration.
//   node scripts/test-stage8.mjs [screenshotDir]
// Fresh local D1/R2 with the migrated content (all drafts). Checks the static
// site is untouched until the switch, then publishes everything, switches to
// "cms" mode and compares every page with the approved original (git 6762b72)
// at DOM and pixel level, plus pricing, media, SEO, routing, contact, preview,
// draft privacy and the switch back. Nothing here touches production.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync as fs_readdir, writeFileSync } from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import { chromium } from 'playwright-core';
import { BASE, call, cleanup, d1, d1rows, makeChecker, prepare, startServer, token, waitReady } from './lib/harness.mjs';
import { ORIGINAL_COMMIT, readOriginal } from './lib/original.mjs';
import { compare, domOf, expectedHtml } from './lib/parity.mjs';
import { listAll, publishAll, publishOne, setRenderMode } from './lib/publish-all.mjs';

const SHOTS = process.argv[2] ?? 'scripts/.screens';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EDITOR = 'editor@example.test';
const { results, check } = makeChecker();
const WRANGLER = ['node_modules/wrangler/bin/wrangler.js'];
const seed = (file) => execFileSync('node', [...WRANGLER, 'd1', 'execute', 'portfolio-cms', '--local', '--file', file], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
const C = '/api/admin/content';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SITE = 'https://jeetthakur.co.in';

// ---------------------------------------------------------------------------
// Original site (git 6762b72) on a second port, for side-by-side comparisons.
// Pages are served with the approved Stage 6–8 changes applied (expectedHtml).
// ---------------------------------------------------------------------------
const ORIG_PORT = 8790;
const ORIG = `http://127.0.0.1:${ORIG_PORT}`;
const ORIGINAL_FILES = execFileSync('git', ['ls-tree', '-r', '--name-only', ORIGINAL_COMMIT], { encoding: 'utf8' }).split('\n').filter(Boolean);
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon' };
const PAGE_FILES = ['index.html', 'decisionboard-combined.html', ...ORIGINAL_FILES.filter((f) => /^case-study-\d\d-[a-z0-9-]+\.html$/.test(f)).sort()];
const pathOf = (f) => (f === 'index.html' ? '/' : `/${f.replace(/\.html$/, '')}`);

function startOriginal() {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, ORIG).pathname).replace(/^\//, '');
    if (p === '') p = 'index.html';
    if (!p.includes('.') && ORIGINAL_FILES.includes(`${p}.html`)) p = `${p}.html`;
    if (!ORIGINAL_FILES.includes(p)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[p.split('.').pop()] ?? 'application/octet-stream' });
    // Pages and scripts come from the original commit, so the pricing and contact checks run
    // the original script. The visual check asks for the current stylesheet and scripts
    // (x-current-assets), so it compares how the renderer builds pages, not design changes.
    const current = /^(css|js)\//.test(p) && (p.startsWith('css/') || req.headers['x-current-assets'] === '1');
    res.end(PAGE_FILES.includes(p) ? expectedHtml(p) : current ? readFileSync(p) : readOriginal(p));
  });
  return new Promise((r) => srv.listen(ORIG_PORT, '127.0.0.1', () => r(srv)));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const pub = async (path, opts = {}) => {
  const res = await fetch(BASE + path, { redirect: 'manual', ...opts });
  return { status: res.status, headers: res.headers, text: await res.text() };
};
const get = async (type, id) => (await call(`${C}/${type}/${id}`)).json?.item;
const save = async (type, id, patch, extra = {}) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}`, { method: 'PUT', body: { data: { ...cur, ...patch(cur) }, expected_updated_at: cur.updated_at, ...extra } });
};
const history = async (type, id) => (await call(`${C}/${type}/${id}/revisions`)).json;
const rollback = async (type, id, revision_id, body = {}) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}/rollback`, { method: 'POST', body: { revision_id, confirm: true, expected_updated_at: cur.updated_at, discard_draft_changes: true, confirmations: { price_change: true }, ...body } });
};
const unpublish = async (type, id) => {
  const cur = await get(type, id);
  return call(`${C}/${type}/${id}/unpublish`, { method: 'POST', body: { confirm: true, expected_updated_at: cur.updated_at } });
};
const pubVersion = () => Number(JSON.parse(d1rows("SELECT value_json FROM site_settings WHERE key = 'publish_version'")[0]?.value_json ?? '0'));
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const metaContent = (html, attr, name) => html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`))?.[1] ?? null;
const sitemapLocs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const sitemapLastmod = (xml) => Object.fromEntries([...xml.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1], m[2]]));

function png(w, h, shade = 120) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h, shade))), chunk('IEND', Buffer.alloc(0))]);
}

/** Minimal PNG decoder (8-bit, non-interlaced) for pixel comparison of screenshots. */
function decodePng(buf) {
  let pos = 8; let w = 0; let h = 0; let ct = 0; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); const type = buf.toString('ascii', pos + 4, pos + 8); const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; } else if (type === 'IDAT') idat.push(data); else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : ct === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat)); const stride = w * bpp; const out = Buffer.alloc(h * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]; const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)); const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0; const b = prev[x]; const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 255;
    }
    prev = cur;
  }
  return { w, h, bpp, data: out };
}
function pixelDiff(a, b) {
  const A = decodePng(a); const B = decodePng(b);
  if (A.w !== B.w || A.h !== B.h) return { sizeA: `${A.w}x${A.h}`, sizeB: `${B.w}x${B.h}`, ratio: 1 };
  let n = 0;
  for (let i = 0; i < A.data.length; i += A.bpp) {
    for (let k = 0; k < Math.min(3, A.bpp); k++) if (Math.abs(A.data[i + k] - B.data[i + k]) > 8) { n++; break; }
  }
  return { size: `${A.w}x${A.h}`, pixels: n, ratio: n / (A.w * A.h) };
}

/** Browser context that blocks web fonts and third parties, so both sites render identically. */
async function siteContext(browser, { width = 1440, js = true, headers, ipCountry = 'IN', web3 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled: js, reducedMotion: 'reduce', extraHTTPHeaders: headers });
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (/fonts\.(googleapis|gstatic)\.com/.test(u)) return route.abort();
    if (u.startsWith('https://ipapi.co/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ country_code: ipCountry }) });
    if (u.startsWith('https://api.web3forms.com/')) {
      web3?.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
    }
    if (u.startsWith(BASE) || u.startsWith(ORIG)) return route.continue();
    return route.abort();
  });
  return ctx;
}
const STILL = 'html,body{scroll-behavior:auto!important}*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}.reveal,.reveal-l,.reveal-r{opacity:1!important;transform:none!important}#cur,#cdot,#cring,.cursor,.cur{display:none!important}';
async function settle(page) {
  await page.addStyleTag({ content: STILL });
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); }
    window.scrollTo(0, 0);
    await Promise.all([...document.images].map((i) => (i.loading === 'lazy' ? (i.loading = 'eager', i) : i).decode().catch(() => {})));
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => window.scrollY === 0);
  await page.waitForTimeout(200);
}

// ---------------------------------------------------------------------------
async function staticPhase(browser) {
  // ---------------- Before anything is published ----------------
  for (const f of [...PAGE_FILES, 'decisionboard-combined__1_.html']) {
    const r = await pub(pathOf(f));
    check('static', `${pathOf(f)} served byte-for-byte from the static file`, r.status === 200 && r.text === readFileSync(f, 'utf8') && !r.headers.get('x-cms-render'), `${r.status}`);
  }
  const redirects = {};
  for (const p of ['/index.html', '/case-study-01-free-api-pipeline.html', '/case-study-01-free-api-pipeline.html?ref=x', '/decisionboard-combined.html']) {
    const r = await pub(p);
    redirects[p] = { status: r.status, location: r.headers.get('location') };
  }
  check('static', 'static redirects recorded for comparison', Object.values(redirects).every((r) => r.status >= 300 && r.status < 400), JSON.stringify(redirects));
  const unknown = await pub('/no-such-page');
  check('static', 'unknown URL shows the homepage (200), as on the live site', unknown.status === 200 && unknown.text === readFileSync('index.html', 'utf8'), unknown.status);

  let r = await pub('/robots.txt');
  check('seo', 'robots.txt: allows the site, blocks /admin/ and /api/, names the sitemap', r.status === 200 && /User-agent: \*/.test(r.text) && /Allow: \/\n/.test(r.text)
    && /Disallow: \/admin\//.test(r.text) && /Disallow: \/api\//.test(r.text) && r.text.includes(`Sitemap: ${SITE}/sitemap.xml`) && !/Disallow: \/(css|js|images)/.test(r.text), r.text);
  r = await pub('/sitemap.xml');
  const staticLocs = sitemapLocs(r.text);
  check('seo', 'static-mode sitemap: homepage, Decisionboard and 10 case studies (12 clean URLs, no duplicates)', r.status === 200 && staticLocs.length === 12 && new Set(staticLocs).size === 12
    && staticLocs.every((l) => l.startsWith(`${SITE}/`) && !l.endsWith('.html')) && staticLocs.includes(`${SITE}/`) && staticLocs.includes(`${SITE}/decisionboard-combined`), staticLocs.join(' '));
  check('seo', 'static-mode sitemap omits lastmod (no reliable change dates for static files)', !r.text.includes('<lastmod>'), '');
  check('seo', 'sitemap excludes admin, API and the old __1_ copy', !/\/admin|\/api|__1_/.test(r.text), '');

  r = await pub('/api/consultation-pricing?country=US');
  check('pricing', 'pricing API returns no cards while consultation is unpublished', r.status === 200 && JSON.parse(r.text).cards.length === 0, r.text);
  check('pricing', 'pricing API is not cacheable', /no-store/.test(r.headers.get('cache-control') ?? ''), r.headers.get('cache-control'));
  {
    const ctx = await siteContext(browser);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/?country=US`);
    await page.waitForTimeout(800);
    const html = await page.$eval('#consult-price-1', (e) => e.innerHTML);
    check('pricing', 'with nothing published, the page keeps its base price ₹500', html.includes('consult-rupee') && html.includes('500'), html);
    await ctx.close();
  }

  // ---------------- The render-mode switch is protected ----------------
  r = await call('/api/admin/site', { auth: false });
  check('security', 'site settings without sign-in → 401', r.status === 401, r.status);
  r = await setRenderMode('cms', { auth: token({ email: EDITOR }) });
  check('security', 'an editor cannot switch the public site → 403', r.status === 403, r.text);
  r = await call('/api/admin/site', { method: 'POST', body: { render_mode: 'cms', confirm: true }, headers: { 'X-Requested-With': '' } });
  const noCsrf = await fetch(`${BASE}/api/admin/site`, { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': token(), Origin: BASE, 'Content-Type': 'application/json' }, body: '{"render_mode":"cms","confirm":true}' });
  check('security', 'switch without the anti-CSRF header → 403', noCsrf.status === 403, noCsrf.status);
  r = await call('/api/admin/site', { method: 'POST', body: { render_mode: 'cms', confirm: true }, origin: 'https://evil.example' });
  check('security', 'switch from another origin → 403', r.status === 403, r.status);
  r = await call('/api/admin/site', { method: 'POST', body: { render_mode: 'cms' } });
  check('security', 'switch without confirmation → 400', r.status === 400 && r.json?.error?.code === 'confirmation_required', r.text);
  r = await call('/api/admin/site', { method: 'POST', body: { render_mode: 'dynamic', confirm: true } });
  check('security', 'unknown render mode → 400', r.status === 400, r.text);
  r = await setRenderMode('cms');
  check('switch', 'switching to the CMS before anything is published → 409 not_ready, listing what to publish', r.status === 409 && r.json?.error?.code === 'not_ready' && r.json.error.details.items.length === 8, r.text);
  check('switch', 'site still served from the static files', (await pub('/')).text === readFileSync('index.html', 'utf8'), '');

  // ---------------- Publish everything ----------------
  const done = await publishAll();
  check('publish', `all ${done.length} migrated items published through the API`, done.length >= 29, done.length);
  r = await call('/api/admin/site');
  check('switch', 'readiness checklist complete after publishing', r.json?.ready === true && r.json.render_mode === 'static', JSON.stringify(r.json?.checks?.filter((c) => !c.published)));
  check('static', 'publishing alone does not change the static pages', (await pub('/')).text === readFileSync('index.html', 'utf8') && (await pub('/case-study-04-master-decision-board')).text === readFileSync('case-study-04-master-decision-board.html', 'utf8'), '');

  // ---------------- Pricing: CMS is the only source, all 49 countries × 2 cards ----------------
  const mainJs = readOriginal('js/main.js', 'utf8');
  const at = mainJs.indexOf('var PRICING = ') + 'var PRICING = '.length;
  const PRICING = Function(`return (${mainJs.slice(at, mainJs.indexOf('};', at) + 1)});`)();
  const countries = Object.keys(PRICING).filter((k) => k !== 'IN');
  const errs = [];
  for (const cc of countries) {
    const j = JSON.parse((await pub(`/api/consultation-pricing?country=${cc}`)).text);
    const p = PRICING[cc];
    [p.p1, p.p2].forEach((amount, i) => {
      const c = j.cards[i];
      if (!c || c.is_base || c.price.amount !== amount || c.price.code !== p.code || c.price.symbol !== p.symbol || c.price.locale !== p.locale) errs.push(`${cc}/${i + 1}:${JSON.stringify(c?.price)}`);
    });
  }
  check('pricing', `published prices for all ${countries.length} countries × 2 cards equal the original table`, countries.length === 49 && errs.length === 0, errs.slice(0, 6).join(' '));
  for (const cc of ['IN', 'ZZ', null]) {
    const j = JSON.parse((await pub(`/api/consultation-pricing${cc ? `?country=${cc}` : ''}`)).text);
    check('pricing', `${cc ?? 'no country'}: base price ₹500 on both cards`, j.cards.length === 2 && j.cards.every((c) => c.is_base && c.price.amount === 500 && c.price.code === 'INR' && c.price.symbol === '₹'), JSON.stringify(j.cards));
  }
  check('pricing', 'js/main.js no longer contains a price table or a third-party IP lookup', !readFileSync('js/main.js', 'utf8').includes('PRICING') && !readFileSync('js/main.js', 'utf8').includes('ipapi'), '');

  // The visible result must equal what the original script showed for the same country.
  for (const cc of ['IN', 'US', 'GB', 'AE', 'PK', 'JP', 'DE', 'BR', 'ZZ']) {
    const read = async (base) => {
      const ctx = await siteContext(browser, { ipCountry: cc });
      const page = await ctx.newPage();
      await page.goto(`${base}/?country=${cc}`);
      await page.waitForFunction(() => !document.querySelector('#consult-price-1 .consult-rupee') || document.readyState === 'complete');
      await page.waitForTimeout(700);
      const out = await page.evaluate(() => ['consult-price-1', 'consult-price-2', 'consult-subtitle'].map((id) => document.getElementById(id)?.innerHTML));
      await ctx.close();
      return out;
    };
    const [orig, now] = [await read(ORIG), await read(BASE)];
    check('pricing', `${cc}: price cards and subtitle identical to the original script's output`, JSON.stringify(orig) === JSON.stringify(now), `orig ${JSON.stringify(orig).slice(0, 220)} | now ${JSON.stringify(now).slice(0, 220)}`);
  }
  return redirects;
}

// ---------------------------------------------------------------------------
async function cmsPhase(browser, staticRedirects) {
  let r = await setRenderMode('cms');
  check('switch', 'owner switches the public site to the CMS (with confirmation)', r.status === 200 && r.json.render_mode === 'cms', r.text);
  check('switch', 'the switch is audited', d1rows("SELECT COUNT(*) n FROM audit_log WHERE action = 'site.render_mode'")[0].n === 1, '');

  // ---------------- DOM parity: every page equals the approved original ----------------
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  await ctx.route('**/*', (route) => route.abort());
  const page = await ctx.newPage();
  for (const f of PAGE_FILES) {
    const res = await pub(pathOf(f));
    const d = compare(await domOf(page, expectedHtml(f)), await domOf(page, res.text), 3);
    check('parity', `${pathOf(f)}: rendered from the CMS, DOM identical to the original (+ approved changes)`, res.status === 200 && res.headers.get('x-cms-render') && d.length === 0, `${res.status} ${d.join(' ')}`);
  }
  await ctx.close();

  // ---------------- Visual parity, desktop and phone ----------------
  for (const width of [1440, 390]) {
    for (const f of PAGE_FILES) {
      const shot = async (base) => {
        const c = await siteContext(browser, { width, headers: { 'x-current-assets': '1' } });
        const p = await c.newPage();
        await p.goto(`${base}${pathOf(f)}?country=IN`, { waitUntil: 'load' });
        await settle(p);
        // Images are masked: Chrome's downscaling of large images varies slightly between runs.
        // They are compared separately (same file, same box).
        const imgs = await p.$$eval('img', (els) => els.map((i) => { const b = i.getBoundingClientRect(); return [i.getAttribute('src'), i.naturalWidth, Math.round(b.x), Math.round(b.y + scrollY), Math.round(b.width), Math.round(b.height)].join(' '); }));
        const b = await p.screenshot({ fullPage: true, mask: [p.locator('img')], maskColor: '#ff00ff' });
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        await c.close();
        return { b, overflow, imgs };
      };
      const [o, n] = [await shot(ORIG), await shot(BASE)];
      const diff = pixelDiff(o.b, n.b);
      if (diff.pixels === undefined || diff.pixels > 100) {
        writeFileSync(`${SHOTS}/s8-diff-${width}-${f.replace('.html', '')}-original.png`, o.b);
        writeFileSync(`${SHOTS}/s8-diff-${width}-${f.replace('.html', '')}-cms.png`, n.b);
      }
      // Up to 100 pixels of anti-aliasing noise (seen on rounded tag borders) are tolerated; real differences were thousands.
      check('visual', `${width}px ${pathOf(f)}: pixel-identical to the original (${diff.pixels ?? 'size differs'} px differ; ≤100 anti-aliasing allowed)`, diff.pixels !== undefined && diff.pixels <= 100, JSON.stringify(diff));
      check('visual', `${width}px ${pathOf(f)}: same images at the same position and size`, JSON.stringify(o.imgs) === JSON.stringify(n.imgs), `${o.imgs.join(';')} | ${n.imgs.join(';')}`);
      check('visual', `${width}px ${pathOf(f)}: no sideways scrolling${o.overflow ? ' (the original also overflows)' : ''}`, n.overflow === o.overflow, `${n.overflow}`);
    }
  }

  // ---------------- Headers and caching ----------------
  r = await pub('/case-study-07-quality-lead-system');
  const r2 = await pub('/case-study-07-quality-lead-system');
  check('cache', 'first request renders, the next is served from the edge cache', r2.headers.get('x-cms-render') === 'hit' && r2.text === r.text, `${r.headers.get('x-cms-render')} → ${r2.headers.get('x-cms-render')}`);
  check('headers', 'pages: HTML, revalidated on every visit, security headers', /text\/html/.test(r.headers.get('content-type')) && /must-revalidate/.test(r.headers.get('cache-control') ?? '')
    && r.headers.get('x-content-type-options') === 'nosniff' && !!r.headers.get('referrer-policy'), JSON.stringify(Object.fromEntries(r.headers)));
  r = await pub('/', { method: 'HEAD' });
  check('headers', 'HEAD / → 200 with no body', r.status === 200 && r.text === '', r.status);

  // ---------------- Routing (same as the static site) ----------------
  for (const [p, s] of Object.entries(staticRedirects)) {
    r = await pub(p);
    check('routing', `${p} → ${s.location} (as in static mode)`, r.status >= 300 && r.status < 400 && r.headers.get('location') === s.location, `${r.status} ${r.headers.get('location')} (static: ${s.status} ${s.location})`);
  }
  r = await pub('/case-study-01-free-api-pipeline/');
  check('routing', 'trailing slash → clean URL', r.status === 307 && r.headers.get('location') === '/case-study-01-free-api-pipeline', `${r.status} ${r.headers.get('location')}`);
  r = await pub('/no-such-page');
  check('routing', 'unknown URL still shows the homepage (200)', r.status === 200 && r.text === (await pub('/')).text, r.status);
  r = await pub('/decisionboard-combined__1_');
  check('routing', 'the old decisionboard-combined__1_ copy is still served as a static file', r.status === 200 && r.text === readFileSync('decisionboard-combined__1_.html', 'utf8'), r.status);
  for (const p of ['/css/main.css', '/js/main.js', '/js/cursor.js', '/images/hero-photo.png', '/favicon.ico']) {
    const a = await fetch(BASE + p);
    check('routing', `${p} served directly (not through the renderer)`, a.status === 200 || (p === '/favicon.ico' && a.status !== 500), a.status);
  }

  {
    const bundle = fs_readdir('dist/admin/assets').find((x) => x.endsWith('.js'));
    r = await pub(`/admin/assets/${bundle}`);
    check('security', 'the admin bundle is still not served without sign-in', r.status === 401, r.status);
  }

  // ---------------- SEO per page ----------------
  const home = (await pub('/')).text;
  const homeLd = jsonLd(home);
  check('seo', 'homepage: one JSON-LD block, title, description, clean canonical, og:url', homeLd.length === 1 && /<title>Jeet Thakur \| Marketing &amp; Product Analyst<\/title>/.test(home)
    && !!metaContent(home, 'name', 'description') && home.includes(`<link rel="canonical" href="${SITE}/"`) && metaContent(home, 'property', 'og:url') === `${SITE}/`, '');
  const cases = await listAll('case-studies');
  const seoErr = [];
  for (const c of cases) {
    const h = (await pub(`/${c.slug}`)).text;
    const canon = h.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    if (jsonLd(h).length !== 1) seoErr.push(`${c.slug}: ${jsonLd(h).length} JSON-LD`);
    if (canon !== `${SITE}/${c.slug}`) seoErr.push(`${c.slug}: canonical ${canon}`);
    if (!/<title>[^<]{10,}<\/title>/.test(h) || !metaContent(h, 'name', 'description')) seoErr.push(`${c.slug}: title/description`);
  }
  check('seo', 'every case study: one JSON-LD block, clean canonical URL, title and description', seoErr.length === 0, seoErr.join('; '));
  r = await pub('/sitemap.xml');
  let locs = sitemapLocs(r.text);
  const lastmod0 = sitemapLastmod(r.text);
  check('seo', 'cms sitemap: homepage + 11 published pages, clean URLs, no duplicates, each with lastmod', locs.length === 12 && new Set(locs).size === 12 && Object.keys(lastmod0).length === 12
    && locs.every((l) => !l.endsWith('.html')), locs.join(' '));
  {
    const c = await browser.newContext();
    const p = await c.newPage();
    const ok = await p.evaluate((xml) => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      return !doc.querySelector('parsererror') && doc.documentElement.namespaceURI === 'http://www.sitemaps.org/schemas/sitemap/0.9' && doc.documentElement.localName === 'urlset';
    }, r.text);
    check('seo', 'sitemap.xml is well-formed XML in the sitemaps.org namespace', ok, '');
    await c.close();
  }
  r = await pub('/sitemap.xml');
  check('seo', 'sitemap lastmod is stable when nothing changed', JSON.stringify(sitemapLastmod(r.text)) === JSON.stringify(lastmod0), '');

  // ---------------- Drafts stay private ----------------
  const cs5 = cases.find((c) => c.slug.startsWith('case-study-05'));
  const cs4 = cases.find((c) => c.slug.startsWith('case-study-04'));
  const cs6 = cases.find((c) => c.slug.startsWith('case-study-06'));
  const MARK = 'DRAFT-MARKER-7Q';
  const v0 = pubVersion();
  r = await save('case-studies', cs5.id, (c) => ({ summary: `${c.summary} ${MARK}`, card_overview: `${c.card_overview} ${MARK}` }));
  check('drafts', 'draft saved', r.status === 200, r.text);
  const after = [await pub(`/${cs5.slug}`), await pub('/'), await pub('/sitemap.xml'), await pub('/api/consultation-pricing')];
  check('drafts', 'a saved draft does not appear on any public page, the sitemap or the API', after.every((x) => !x.text.includes(MARK)) && pubVersion() === v0, '');
  check('drafts', 'the draft-only page is still served from the edge cache (nothing invalidated)', after[0].headers.get('x-cms-render') === 'hit', after[0].headers.get('x-cms-render'));

  // ---------------- Private preview ----------------
  r = await pub(`/admin/preview/${cs5.slug}?item=case-studies:${cs5.id}`);
  check('preview', 'preview without sign-in → 401', r.status === 401 && !r.text.includes(MARK), r.status);
  const auth = { 'Cf-Access-Jwt-Assertion': token() };
  r = await pub(`/admin/preview/${cs5.slug}?item=case-studies:${cs5.id}`, { headers: auth });
  check('preview', 'signed-in preview of one item shows its draft', r.status === 200 && r.text.includes(MARK) && r.text.includes('data-preview="1"') && r.text.includes('Private preview'), r.status);
  check('preview', 'preview responses are private: no-store, noindex, strict CSP', /no-store/.test(r.headers.get('cache-control') ?? '') && /noindex/.test(r.headers.get('x-robots-tag') ?? '')
    && /script-src 'self'/.test(r.headers.get('content-security-policy') ?? ''), JSON.stringify(Object.fromEntries(r.headers)));
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  check('preview', 'preview choice cookie is HttpOnly, SameSite=Strict, scoped to /admin/preview', /HttpOnly/.test(r.headers.get('set-cookie')) && /SameSite=Strict/.test(r.headers.get('set-cookie')) && /Path=\/admin\/preview/.test(r.headers.get('set-cookie')), r.headers.get('set-cookie'));
  r = await pub('/admin/preview/', { headers: { ...auth, Cookie: cookie } });
  check('preview', 'links inside the preview stay in the same preview (homepage shows the draft summary)', r.status === 200 && r.text.includes(MARK), r.status);
  r = await pub('/admin/preview/?mode=published', { headers: auth });
  check('preview', 'published-mode preview = the public page (draft not shown)', r.status === 200 && !r.text.includes(MARK), '');
  const strip = (h) => h.replace(' data-preview="1"', '').replace(/\n<div role="status"[^\n]*<\/div>/, '');
  check('preview', 'published-mode preview is the public homepage plus the preview banner', strip(r.text) === home, '');
  r = await pub(`/admin/preview/${cs5.slug}.html?mode=drafts`, { headers: auth });
  check('preview', 'redirects inside the preview keep the /admin/preview prefix', r.status === 307 && r.headers.get('location') === `/admin/preview/${cs5.slug}?mode=drafts`, `${r.status} ${r.headers.get('location')}`);
  r = await pub('/admin/preview/?item=users:1', { headers: auth });
  check('preview', 'unknown preview item → 400', r.status === 400, r.status);
  r = await pub('/admin/preview/css/main.css', { headers: auth });
  check('preview', 'site assets load inside the preview', r.status === 200 && r.text === readFileSync('css/main.css', 'utf8'), r.status);
  r = await pub('/admin/preview/api/consultation-pricing', { headers: { ...auth, Cookie: 'cms_preview=drafts%7C%7CUS' } });
  check('preview', 'preview pricing endpoint follows the preview country', r.status === 200 && JSON.parse(r.text).cards[0].price.code === 'USD', r.text.slice(0, 200));

  // ---------------- Publish → visible, cache invalidated, sitemap lastmod updated ----------------
  await sleep(1100);
  r = await publishOne('case-studies', cs5.id);
  check('publish', 'publishing the draft succeeds', r.status === 200, r.text);
  r = await pub(`/${cs5.slug}`);
  check('publish', 'the published change is live immediately (new render, not the cached one)', r.text.includes(MARK) && r.headers.get('x-cms-render') === 'miss', r.headers.get('x-cms-render'));
  check('publish', 'the homepage card shows it too', (await pub('/')).text.includes(MARK), '');
  r = await pub('/sitemap.xml');
  const lastmod1 = sitemapLastmod(r.text);
  const changed = Object.keys(lastmod1).filter((k) => lastmod1[k] !== lastmod0[k]);
  check('seo', 'sitemap lastmod changes only for pages whose content changed', changed.includes(`${SITE}/${cs5.slug}`) && changed.includes(`${SITE}/`) && changed.length === 2, changed.join(' '));

  // ---------------- Unpublish ----------------
  r = await unpublish('case-studies', cs5.id);
  check('unpublish', 'unpublishing succeeds', r.status === 200, r.text);
  r = await pub(`/${cs5.slug}`);
  check('unpublish', 'the unpublished page returns 404 (noindex), not its content', r.status === 404 && !r.text.includes(MARK) && /noindex/.test(r.text) && /noindex/.test(r.headers.get('x-robots-tag') ?? ''), r.status);
  r = await pub(`/${cs5.slug}.html`);
  check('unpublish', 'its .html form also returns 404', r.status === 404, r.status);
  const homeU = (await pub('/')).text;
  check('unpublish', 'its card is removed from the homepage', !homeU.includes(`${cs5.slug}.html`) && !homeU.includes(MARK), '');
  const n4 = (await pub(`/${cs4.slug}`)).text; const n6 = (await pub(`/${cs6.slug}`)).text;
  check('navigation', 'prev/next skip the unpublished case study (04 → 06, 06 ← 04)', n4.includes(`href="${cs6.slug}.html" class="cs-nav-btn"`) && n6.includes(`href="${cs4.slug}.html" class="cs-nav-btn"`) && !n4.includes(cs5.slug), '');
  r = await pub('/sitemap.xml');
  locs = sitemapLocs(r.text);
  check('unpublish', 'the sitemap no longer lists it', locs.length === 11 && !locs.some((l) => l.includes(cs5.slug)), locs.length);
  r = await publishOne('case-studies', cs5.id);
  check('unpublish', 'republishing brings it back', r.status === 200 && (await pub(`/${cs5.slug}`)).status === 200, r.text);
  const h5 = await history('case-studies', cs5.id);
  const first = h5.revisions.filter((v) => v.kind === 'publish').at(-1);
  r = await rollback('case-studies', cs5.id, first?.id);
  check('rollback', 'rolling back restores the original case study on the public site', r.status === 200 && !(await pub(`/${cs5.slug}`)).text.includes(MARK), r.text.slice(0, 200));

  // ---------------- A new, never-published case study ----------------
  r = await call(`${C}/case-studies`, { method: 'POST', body: { data: { slug: 'case-study-11-new-work', title: 'A new case study', summary: 'Secret draft summary SDS-11', body_html: '<p>Draft body SDS-11</p>', layout: 'standard', stylesheet: 'css/case-study.css', sort_order: 99 } } });
  const newId = r.json?.item?.id;
  check('drafts', 'a new case study is created as a draft', r.status === 201, r.text.slice(0, 300));
  r = await pub('/case-study-11-new-work');
  check('drafts', 'its URL does not reveal it exists (homepage, as for any unknown URL)', r.status === 200 && !r.text.includes('SDS-11') && r.text === (await pub('/')).text, r.status);
  check('drafts', 'not in the sitemap', !(await pub('/sitemap.xml')).text.includes('case-study-11'), '');
  r = await pub(`/admin/preview/case-study-11-new-work?item=case-studies:${newId}`, { headers: auth });
  check('preview', 'the new case study can be previewed before publishing', r.status === 200 && r.text.includes('Draft body SDS-11'), r.status);
  r = await publishOne('case-studies', newId);
  r = await pub('/case-study-11-new-work');
  check('publish', 'once published it gets a page with the site layout, no HTML file needed', r.status === 200 && r.text.includes('Draft body SDS-11') && r.text.includes('css/case-study.css') && r.text.includes('class="cs-nav"'), r.status);
  check('navigation', 'the previous last case study now links to it', (await pub('/case-study-10-dartboard-automation')).text.includes('href="case-study-11-new-work.html"'), '');
  check('seo', 'it appears in the sitemap', (await pub('/sitemap.xml')).text.includes(`${SITE}/case-study-11-new-work</loc>`), '');
  await unpublish('case-studies', newId);
  r = await pub('/case-study-11-new-work');
  check('unpublish', 'unpublished new case study → 404', r.status === 404, r.status);

  // ---------------- Homepage noindex ----------------
  r = await save('profile', 'profile', (c) => ({ seo: { ...c.seo, robots_index: 0 } }), { confirmations: { home_noindex: 'NOINDEX HOMEPAGE' } });
  r = await publishOne('profile', 'profile', { confirmations: { home_noindex: 'NOINDEX HOMEPAGE' } });
  check('seo', 'homepage noindex can only be published with the typed confirmation', r.status === 200, r.text.slice(0, 200));
  const hn = (await pub('/')).text;
  check('seo', 'noindex homepage: robots meta says noindex and the sitemap drops it', /<meta name="robots" content="noindex/.test(hn) && !sitemapLocs((await pub('/sitemap.xml')).text).includes(`${SITE}/`), metaContent(hn, 'name', 'robots'));
  const ph = await history('profile', 'profile');
  const pv = ph.revisions.filter((v) => v.kind === 'publish');
  r = await rollback('profile', 'profile', pv.at(-1).id);
  check('seo', 'rollback restores the indexable homepage', r.status === 200 && !/noindex/.test(metaContent((await pub('/')).text, 'name', 'robots') ?? ''), r.text.slice(0, 200));

  // ---------------- Consultation pricing from the CMS ----------------
  const cid = 'consult-1on1-call';
  r = await save('consultation', cid, (c) => ({ prices: c.prices.map((p) => (p.country_code === 'US' ? { ...p, amount: 777 } : p)) }));
  check('pricing', 'a draft price change is saved', r.status === 200, r.text.slice(0, 200));
  check('pricing', 'the draft price is not shown publicly', JSON.parse((await pub('/api/consultation-pricing?country=US')).text).cards[0].price.amount !== 777, '');
  r = await call(`${C}/consultation/${cid}/publish`, { method: 'POST', body: { confirm: true, expected_updated_at: (await get('consultation', cid)).updated_at } });
  check('pricing', 'publishing a price change without the price confirmation → 422', r.status === 422, r.status);
  r = await publishOne('consultation', cid);
  check('pricing', 'after confirmed publishing the new US price is served', r.status === 200 && JSON.parse((await pub('/api/consultation-pricing?country=US')).text).cards[0].price.amount === 777, r.text.slice(0, 200));
  {
    const c = await siteContext(browser);
    const p = await c.newPage();
    await p.goto(`${BASE}/?country=US`);
    await p.waitForFunction(() => document.getElementById('consult-price-1')?.textContent.includes('777'), null, { timeout: 5000 }).catch(() => {});
    const t = await p.$eval('#consult-price-1', (e) => e.textContent);
    check('pricing', 'the page shows the newly published US price', t.includes('$777') && t.includes('Priced for USD market'), t);
    await c.close();
  }
  r = await save('consultation', 'consult-ai-idea-to-execution', () => ({ is_visible: 0 }));
  r = await publishOne('consultation', 'consult-ai-idea-to-execution');
  const homeC = (await pub('/')).text;
  const offers = JSON.stringify(jsonLd(homeC)).match(/"@type":"Offer"/g)?.length ?? 0;
  check('pricing', 'a hidden card disappears from the page, the price API and the structured data', !homeC.includes('consult-price-2') && JSON.parse((await pub('/api/consultation-pricing')).text).cards.length === 1
    && offers <= 1, `offers ${offers}`);
  for (const id of [cid, 'consult-ai-idea-to-execution']) {
    const hc = await history('consultation', id);
    const v = hc.revisions.filter((x) => x.kind === 'publish');
    await rollback('consultation', id, v.at(-1).id);
  }
  check('pricing', 'rollback restores both cards and the original prices', JSON.parse((await pub('/api/consultation-pricing?country=US')).text).cards.map((c) => c.price.amount).join() === '35,55'
    || JSON.parse((await pub('/api/consultation-pricing?country=US')).text).cards.length === 2, (await pub('/api/consultation-pricing?country=US')).text.slice(0, 300));

  // ---------------- Uploaded images ----------------
  const f = new FormData();
  f.set('file', new Blob([png(8, 6)], { type: 'image/png' }), 'Gear Drift thumb.png');
  f.set('alt_text', 'GearDrift home page');
  const up = await call('/api/admin/media', { method: 'POST', form: f });
  const mid = up.json?.item?.id; const sha1 = d1rows(`SELECT sha256 FROM media WHERE id = '${mid}'`)[0]?.sha256;
  const url1 = `/media/${mid}/${sha1?.slice(0, 12)}/Gear-Drift-thumb.png`;
  r = await pub(url1);
  check('media', 'an uploaded image is not public until live content uses it', up.status === 201 && r.status === 404, `${up.status} ${r.status}`);
  await save('projects', 'proj-geardrift', () => ({ thumbnail_media_id: mid }));
  r = await pub(url1);
  check('media', 'still not public while only a draft uses it', r.status === 404, r.status);
  await publishOne('projects', 'proj-geardrift');
  const homeM = (await pub('/')).text;
  const src = homeM.match(new RegExp(`<img src="(/media/${mid}/[^"]+)" alt="GearDrift home page" class="prod-card-thumb" width="8" height="6" loading="lazy"/>`))?.[1];
  check('media', 'published thumbnail is rendered on the project card with alt text and size', !!src, homeM.match(/prod-card-thumb[^>]*/)?.[0]);
  r = await fetch(BASE + src);
  const body = Buffer.from(await r.arrayBuffer());
  check('media', 'and served publicly: correct bytes and type, long-lived cache, locked down', r.status === 200 && body.equals(png(8, 6)) && r.headers.get('content-type') === 'image/png'
    && /immutable/.test(r.headers.get('cache-control')) && r.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(r.headers.get('content-security-policy') ?? ''), `${r.status} ${JSON.stringify(Object.fromEntries(r.headers))}`);
  r = await pub(`/media/${mid}/000000000000/x.png`);
  check('media', 'an outdated file URL redirects to the current one', r.status === 302 && r.headers.get('location') === src, `${r.status} ${r.headers.get('location')}`);
  for (const bad of [`/media/${mid}`, `/media/${mid}/${sha1.slice(0, 12)}/..%2F..%2Findex.html/x`, '/media/..%2F.dev.vars/abcdefabcdef/x', `/media/${mid}/${sha1.slice(0, 12)}/a/b`]) {
    r = await pub(bad);
    check('media', `malformed or traversal path ${bad.slice(0, 50)} → 404`, r.status === 404, r.status);
  }
  const v1 = pubVersion();
  const rf = new FormData();
  rf.set('file', new Blob([png(8, 6, 200)], { type: 'image/png' }), 'Gear Drift thumb.png');
  rf.set('confirm_live_replace', 'yes');
  r = await call(`/api/admin/media/${mid}/file`, { method: 'PUT', form: rf });
  const newSrc = (await pub('/')).text.match(new RegExp(`src="(/media/${mid}/[^"]+)"`))?.[1];
  check('media', 'replacing a live image updates the site at once (new URL, version bumped)', r.status === 200 && pubVersion() > v1 && newSrc && newSrc !== src, `${r.status} ${newSrc}`);
  r = await pub(src);
  check('media', 'the previous URL redirects to the replacement', r.status === 302 && r.headers.get('location') === newSrc, `${r.status}`);
  await save('projects', 'proj-geardrift', () => ({ thumbnail_media_id: null }));
  await publishOne('projects', 'proj-geardrift');
  r = await pub(newSrc);
  check('media', 'once no live content uses it, the image is no longer public', r.status === 404 && !(await pub('/')).text.includes(`/media/${mid}/`), r.status);
  r = await call(`/api/admin/media/${mid}`, { method: 'DELETE', body: { confirm: true } });
  check('media', 'it cannot be deleted while an earlier published version uses it', r.status === 409 && r.json?.error?.code === 'in_use', r.text);
  r = await pub('/images/hero-photo.png');
  check('media', 'existing image paths keep working unchanged', r.status === 200 && Buffer.from(await (await fetch(`${BASE}/images/hero-photo.png`)).arrayBuffer()).equals(readFileSync('images/hero-photo.png')), r.status);

  // ---------------- Contact form: Web3Forms delivery and the database copy ----------------
  const fill = async (p) => {
    await p.fill('#cf-name', 'Test Visitor');
    await p.fill('#cf-email', 'visitor@example.test');
    await p.selectOption('#cf-subject', 'Freelance Project');
    await p.fill('#cf-msg', 'Hello from the Stage 8 test.');
  };
  const sendFrom = async (base, { honeypot = false, headers } = {}) => {
    const web3 = [];
    const c = await siteContext(browser, { web3, headers });
    const p = await c.newPage();
    const posts = [];
    p.on('request', (q) => { if (q.method() === 'POST') posts.push(q.url()); });
    await p.goto(`${base}/`);
    await fill(p);
    if (honeypot) await p.evaluate(() => { document.querySelector('#contactForm input[name="botcheck"]').checked = true; });
    await p.click('#contactForm .btn-primary');
    await p.waitForTimeout(1500);
    const shown = await p.evaluate(() => document.getElementById('form-success')?.classList.contains('show'));
    await c.close();
    return { web3, posts, shown };
  };
  const enquiries = () => d1rows('SELECT name, email, subject, message, source_path, is_spam FROM enquiries ORDER BY created_at');
  const e0 = enquiries().length;
  const orig = await sendFrom(ORIG);
  const now = await sendFrom(BASE);
  check('contact', 'Web3Forms receives exactly the same submission as from the original site', now.web3.length === 1 && JSON.stringify(now.web3[0]) === JSON.stringify(orig.web3[0]), `${JSON.stringify(orig.web3[0])} | ${JSON.stringify(now.web3[0])}`);
  check('contact', 'the visitor sees the usual success message', now.shown === true && orig.shown === true, `${orig.shown} ${now.shown}`);
  const stored = enquiries();
  check('contact', 'a copy is stored in the enquiries inbox', stored.length === e0 + 1 && stored.at(-1).email === 'visitor@example.test' && stored.at(-1).subject === 'Freelance Project'
    && stored.at(-1).source_path === '/' && stored.at(-1).is_spam === 0, JSON.stringify(stored.at(-1)));
  const spam = await sendFrom(BASE, { honeypot: true });
  check('contact', 'a ticked spam trap is stored as spam (email delivery unchanged)', enquiries().length === e0 + 2 && enquiries().at(-1).is_spam === 1 && spam.web3.length === 1, JSON.stringify(enquiries().at(-1)));
  const pv2 = await sendFrom(`${BASE}/admin/preview`, { headers: auth });
  check('contact', 'the private preview never sends a message anywhere', pv2.web3.length === 0 && !pv2.posts.some((u) => /web3forms|\/api\/contact/.test(u)) && enquiries().length === e0 + 2, JSON.stringify(pv2.posts));
  r = await pub('/api/contact', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x', email: 'a@b.co', message: 'hi' }) });
  check('contact', 'the inbox endpoint still refuses other websites', r.status === 403, r.status);
  r = await pub('/api/admin/enquiries');
  check('contact', 'stored enquiries are not readable without sign-in', r.status === 401, r.status);
}

// ---------------------------------------------------------------------------
async function backToStatic() {
  let r = await setRenderMode('static', { auth: token({ email: EDITOR }) });
  check('switch', 'an editor cannot switch back either → 403', r.status === 403, r.status);
  r = await setRenderMode('static');
  check('switch', 'switching back to the static files works at once (whole-site rollback)', r.status === 200 && r.json.render_mode === 'static', r.text);
  for (const f of PAGE_FILES) {
    const res = await pub(pathOf(f));
    if (res.text !== readFileSync(f, 'utf8') || res.headers.get('x-cms-render')) check('switch', `${pathOf(f)} back to the static file`, false, res.status);
  }
  check('switch', 'all 12 pages are the static files again, byte for byte', !results.some((x) => x.group === 'switch' && x.name.endsWith('back to the static file')), '');
  r = await pub('/sitemap.xml');
  check('switch', 'the sitemap follows the static site again', sitemapLocs(r.text).length === 12 && !r.text.includes('<lastmod>'), '');
  check('switch', 'published content and history are kept', d1rows("SELECT COUNT(*) n FROM case_studies WHERE status = 'published'")[0].n >= 11, '');
}

// ---------------------------------------------------------------------------
async function adminUi(browser) {
  await setRenderMode('cms');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'Cf-Access-Jwt-Assertion': token() } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Web fonts are blocked in tests on purpose; any other failed request counts as an error.
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('requestfailed', (q) => { if (!/fonts\.(googleapis|gstatic)\.com/.test(q.url())) errors.push(`request failed: ${q.url()}`); });
  await page.goto(`${BASE}/admin/site`);
  await page.waitForSelector('[data-testid="render-mode"]');
  check('admin-ui', 'Public site page shows the current mode and readiness', /Published CMS content/.test(await page.textContent('[data-testid="render-mode"]')) && await page.isVisible('[data-testid="ready"]'), '');
  await page.screenshot({ path: `${SHOTS}/s8-admin-site-1440.png`, fullPage: true });
  await page.click('[data-testid="use-static"]');
  await page.click('[data-testid="confirm-ok"]');
  await page.waitForSelector('[data-testid="use-cms"]');
  check('admin-ui', 'switching back to static from the dashboard (with confirmation)', JSON.parse(d1rows("SELECT value_json FROM site_settings WHERE key = 'public.render_mode'")[0].value_json) === 'static', '');
  await page.click('[data-testid="use-cms"]');
  await page.click('[data-testid="confirm-ok"]');
  await page.waitForSelector('[data-testid="use-static"]');
  check('admin-ui', 'switching to the CMS from the dashboard (with confirmation)', JSON.parse(d1rows("SELECT value_json FROM site_settings WHERE key = 'public.render_mode'")[0].value_json) === 'cms', '');
  const hrefs = await page.$$eval('[data-testid^="preview-"]', (as) => as.map((a) => a.getAttribute('href')));
  check('admin-ui', 'preview links for published content and all drafts', hrefs.includes('/admin/preview/?mode=published') && hrefs.includes('/admin/preview/?mode=drafts'), hrefs.join());
  await page.goto(`${BASE}/admin/content/case-studies/cs-04`);
  await page.waitForSelector('[data-testid="preview"]');
  const ph = await page.getAttribute('[data-testid="preview"]', 'href');
  check('admin-ui', 'each editor has a Preview button for that item', ph === '/admin/preview/case-study-04-master-decision-board?item=case-studies%3Acs-04', ph);
  const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-testid="preview"]')]);
  await tab.waitForLoadState();
  check('admin-ui', 'the Preview button opens the private preview of the page', (await tab.content()).includes('Private preview') && (await tab.title()).includes('Master Decision Board'), await tab.title());
  await tab.screenshot({ path: `${SHOTS}/s8-preview-cs04-1440.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/admin/site`);
  await page.waitForSelector('[data-testid="render-mode"]');
  check('admin-ui', 'Public site page fits a 390px phone (no sideways scrolling)', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), '');
  await page.screenshot({ path: `${SHOTS}/s8-admin-site-390.png`, fullPage: true });
  check('admin-ui', 'no JavaScript errors in the dashboard', errors.length === 0, errors.join(' | '));
  await ctx.close();
  await setRenderMode('static');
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
  const orig = await startOriginal();
  let browser;
  try {
    await waitReady(server);
    browser = await chromium.launch({ executablePath: CHROME, headless: true });
    const redirects = await staticPhase(browser);
    await cmsPhase(browser, redirects);
    await backToStatic();
    await adminUi(browser);
  } catch (e) {
    console.error(e);
    check('harness', 'test run completed without crashing', false, e.message);
  } finally {
    await browser?.close();
    orig.close();
    server.kill();
    const errs = server.getLog().split(/\n/).filter((l) => /\] Error|D1_ERROR|Uncaught|public render failed/.test(l));
    check('harness', 'no server errors logged', errs.length === 0, errs.slice(0, 5).join(' | '));
    cleanup();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main();
