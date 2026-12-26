// Stage 4 security and authentication tests.
// Runs the real Workers runtime (wrangler pages dev) against a throwaway local D1.
// Access tokens are signed with a locally generated RSA key, which the server
// trusts ONLY in development on localhost (verified below).
//
// Usage: node scripts/test-stage4.mjs
import { spawn, execFileSync } from 'node:child_process';
import { generateKeyPairSync, createSign, randomBytes } from 'node:crypto';
import { rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';

const PORT = 8788;
const PROD_PORT = 8789;
const BASE = `http://127.0.0.1:${PORT}`;
const TEAM = 'https://test-team.cloudflareaccess.com';
const AUD = 'test-aud-0123456789';
const OWNER = 'owner@example.test';
const INACTIVE = 'inactive@example.test';
const WRANGLER = ['node_modules/wrangler/bin/wrangler.js'];
const results = [];

// ---------------------------------------------------------------------------
// Keys and tokens
// ---------------------------------------------------------------------------
const mkKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const good = mkKey();
const rogue = mkKey();
const KID = 'test-kid-1';
const jwk = { ...good.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };

const b64u = (b) => Buffer.from(b).toString('base64url');
function sign(payload, { key = good.privateKey, kid = KID, alg = 'RS256' } = {}) {
  const head = b64u(JSON.stringify({ alg, kid, typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const s = createSign('RSA-SHA256');
  s.update(`${head}.${body}`);
  return `${head}.${body}.${b64u(s.sign(key))}`;
}
const now = () => Math.floor(Date.now() / 1000);
const claims = (over = {}) => ({ iss: TEAM, aud: [AUD], email: OWNER, sub: 'u1', iat: now() - 10, nbf: now() - 10, exp: now() + 600, type: 'app', ...over });
const ownerToken = () => sign(claims());

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
function devVars(extra = {}) {
  const vars = {
    ENVIRONMENT: 'development',
    DEV_ACCESS_JWKS: JSON.stringify({ keys: [jwk] }),
    CF_ACCESS_TEAM_DOMAIN: TEAM,
    CF_ACCESS_AUD: AUD,
    ADMIN_EMAILS: `${OWNER.toUpperCase()}, ${INACTIVE}`,
    IP_HASH_SALT: randomBytes(16).toString('hex'),
    SITE_ORIGIN: BASE,
    ...extra,
  };
  return Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n';
}

function d1(sql) {
  return execFileSync('node', [...WRANGLER, 'd1', 'execute', 'portfolio-cms', '--local', '--json', '--command', sql], {
    encoding: 'utf8', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
  });
}
const d1rows = (sql) => JSON.parse(d1(sql))[0].results;

function startServer(port, extraArgs = []) {
  const p = spawn('node', [...WRANGLER, 'pages', 'dev', 'dist', '--port', String(port), '--ip', '127.0.0.1', ...extraArgs], {
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  p.getLog = () => log;
  return p;
}

async function waitReady(port, proc) {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/css/main.css`);
      if (r.status === 200) return;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server on ${port} did not start:\n${proc.getLog().slice(-2000)}`);
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------
async function req(path, { method = 'GET', token, body, headers = {}, origin = BASE, csrf = true, base = BASE, rawBody, contentType } = {}) {
  const h = { ...headers };
  if (token) h['Cf-Access-Jwt-Assertion'] = token;
  if (method !== 'GET' && origin) h.Origin = origin;
  if (method !== 'GET' && csrf) h['X-Requested-With'] = 'portfolio-admin';
  if (body !== undefined || rawBody !== undefined) h['Content-Type'] = contentType ?? 'application/json';
  const res = await fetch(base + path, { method, headers: h, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined), redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, headers: res.headers, text, json };
}

function check(group, name, ok, detail = '') {
  results.push({ group, name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${ok ? '' : `  -> ${detail}`}`);
}

const auth = { token: undefined };
const A = () => ({ token: ownerToken() });

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
async function run() {
  // ---------------- Authentication ----------------
  let r = await req('/api/admin/me');
  check('auth', 'no token → 401', r.status === 401, r.status);
  check('auth', '401 body has no stack trace or internals', !/at\s+\w+\s*\(|\.ts:\d+|stack/i.test(r.text), r.text);

  r = await req('/api/admin/me', { token: 'not.a.jwt' });
  check('auth', 'malformed token → 401', r.status === 401, r.status);

  r = await req('/api/admin/me', { token: sign(claims(), { key: rogue.privateKey }) });
  check('auth', 'token signed with a different key → 401', r.status === 401 && r.json?.error?.details?.reason === 'bad_signature', r.text);

  r = await req('/api/admin/me', { token: sign(claims({ exp: now() - 3600, iat: now() - 7200, nbf: now() - 7200 })) });
  check('auth', 'expired token → 401', r.status === 401 && r.json?.error?.details?.reason === 'expired', r.text);

  r = await req('/api/admin/me', { token: sign(claims({ aud: ['some-other-app'] })) });
  check('auth', 'wrong audience → 401', r.status === 401 && r.json?.error?.details?.reason === 'bad_audience', r.text);

  r = await req('/api/admin/me', { token: sign(claims({ iss: 'https://evil.cloudflareaccess.com' })) });
  check('auth', 'wrong issuer → 401', r.status === 401 && r.json?.error?.details?.reason === 'bad_issuer', r.text);

  r = await req('/api/admin/me', { token: sign(claims(), { kid: 'unknown-kid' }) });
  check('auth', 'unknown key id → 401', r.status === 401, r.text);

  const none = `${b64u(JSON.stringify({ alg: 'none', kid: KID }))}.${b64u(JSON.stringify(claims()))}.`;
  r = await req('/api/admin/me', { token: none });
  check('auth', 'alg "none" token → 401', r.status === 401, r.text);

  const hs = `${b64u(JSON.stringify({ alg: 'HS256', kid: KID }))}.${b64u(JSON.stringify(claims()))}.${b64u('x')}`;
  r = await req('/api/admin/me', { token: hs });
  check('auth', 'HS256 (algorithm confusion) token → 401', r.status === 401, r.text);

  const tampered = ownerToken().split('.');
  tampered[1] = b64u(JSON.stringify(claims({ email: 'attacker@example.test' })));
  r = await req('/api/admin/me', { token: tampered.join('.') });
  check('auth', 'payload tampered after signing → 401', r.status === 401, r.text);

  r = await req('/api/admin/me', { token: sign(claims({ email: undefined, common_name: 'svc' })) });
  check('auth', 'service token without email → 401', r.status === 401, r.text);

  r = await req('/api/admin/me', { token: sign(claims({ email: 'stranger@example.test' })) });
  check('auth', 'valid token, email not on allow-list → 403', r.status === 403, r.text);

  r = await req('/api/admin/me', { token: sign(claims({ email: INACTIVE })) });
  check('auth', 'allow-listed but deactivated admin → 403', r.status === 403, r.text);

  r = await req('/api/admin/me', A());
  check('auth', 'valid owner token → 200', r.status === 200 && r.json?.email === OWNER, r.text);
  check('auth', 'allow-list matching is case-insensitive', r.json?.email === OWNER, r.text);
  check('headers', 'admin API: Cache-Control no-store', /no-store/.test(r.headers.get('cache-control') ?? ''), r.headers.get('cache-control'));
  check('headers', 'admin API: X-Robots-Tag noindex', /noindex/.test(r.headers.get('x-robots-tag') ?? ''), r.headers.get('x-robots-tag'));
  check('headers', 'admin API: X-Frame-Options DENY + nosniff', r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff', '');
  check('headers', 'admin API: no CORS headers granted', !r.headers.get('access-control-allow-origin'), r.headers.get('access-control-allow-origin'));

  r = await req('/api/admin/does-not-exist');
  check('auth', 'unknown admin path without token → 401 (no route enumeration)', r.status === 401, r.status);
  r = await req('/api/admin/does-not-exist', A());
  check('auth', 'unknown admin path with token → 404', r.status === 404, r.status);

  r = await req('/admin');
  check('admin page', '/admin without token → 401 page', r.status === 401 && /Sign-in required/.test(r.text), r.status);
  r = await req('/admin/some/client/route');
  check('admin page', '/admin/* without token → 401', r.status === 401, r.status);
  r = await req('/admin', { token: sign(claims({ email: 'stranger@example.test' })) });
  check('admin page', '/admin wrong account → 403 page', r.status === 403, r.status);
  r = await req('/admin', A());
  check('admin page', '/admin with token → 200', r.status === 200 && /Portfolio admin/.test(r.text), `${r.status} ${r.text.slice(0, 120)}`);
  check('admin page', '/admin CSP set (script-src self, frame-ancestors none)', /script-src 'self'/.test(r.headers.get('content-security-policy') ?? '') && /frame-ancestors 'none'/.test(r.headers.get('content-security-policy') ?? ''), r.headers.get('content-security-policy'));
  check('admin page', '/admin no-store + noindex', /no-store/.test(r.headers.get('cache-control') ?? '') && /noindex/.test(r.headers.get('x-robots-tag') ?? ''), '');
  r = await req('/admin/index.html');
  check('admin page', 'admin static file path without token → not served', r.status === 401 || (r.status >= 300 && r.status < 400 && !/Portfolio admin/.test(r.text)), `${r.status}`);

  // ---------------- CSRF ----------------
  const project = {
    slug: 'test-project', name: 'Test Project', project_group: 'freelance', category_label: 'Freelance Client · Test',
    badge_style: 'default', description: 'A test project.', layout: 'half', accent: 'none',
    cta_label: 'View', cta_url: 'https://example.com/', technologies: ['React', 'Vite'],
    highlights: [{ label: 'Scope', body_html: 'Built <strong>things</strong>.', style: 'default' }],
  };
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: project }, origin: null });
  check('csrf', 'write without Origin → 403', r.status === 403, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: project }, origin: 'https://evil.example' });
  check('csrf', 'write from another origin → 403', r.status === 403, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: project }, csrf: false });
  check('csrf', 'write without X-Requested-With → 403', r.status === 403, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), rawBody: JSON.stringify({ data: project }), contentType: 'text/plain' });
  check('csrf', 'write as text/plain (form-style) → 415', r.status === 415, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', body: { data: project } });
  check('csrf', 'write without token → 401', r.status === 401, r.text);

  // ---------------- Validation and CRUD ----------------
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: project } });
  check('crud', 'create project → 201 as draft', r.status === 201 && r.json?.item?.status === 'draft', r.text);
  const pid = r.json?.item?.id;
  check('crud', 'technologies and highlights saved', JSON.stringify(r.json?.item?.technologies) === '["React","Vite"]' && r.json?.item?.highlights?.length === 1, r.text);
  const projectUpdatedAt = r.json?.item?.updated_at;

  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'other' , name: '' } } });
  check('validation', 'missing required field → 422 with field errors', r.status === 422 && r.json?.error?.details?.fields?.name, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'x2', is_admin: true } } });
  check('validation', 'unknown field rejected → 422', r.status === 422 && r.json?.error?.details?.fields?.is_admin, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'Bad Slug!' } } });
  check('validation', 'invalid slug → 422', r.status === 422 && r.json?.error?.details?.fields?.slug, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'admin' } } });
  check('validation', 'reserved slug "admin" → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'x3', cta_url: 'javascript:alert(1)' } } });
  check('validation', 'javascript: URL → 422', r.status === 422 && r.json?.error?.details?.fields?.cta_url, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'x4', cta_url: 'data:text/html,<script>alert(1)</script>' } } });
  check('validation', 'data: URL → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'x5', layout: 'giant' } } });
  check('validation', 'invalid enum value → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'x6', name: 'a'.repeat(500) } } });
  check('validation', 'over-long text → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: { ...project, slug: 'x7', thumbnail_media_id: 'nonexistent' } } });
  check('validation', 'reference to missing media → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), body: { data: project } });
  check('validation', 'duplicate slug → 409', r.status === 409, r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), rawBody: '{"data": ', contentType: 'application/json' });
  check('errors', 'invalid JSON → 400 with generic message', r.status === 400 && r.json?.error?.code === 'invalid_json', r.text);
  r = await req('/api/admin/content/projects', { method: 'POST', token: ownerToken(), rawBody: JSON.stringify({ data: { ...project, description: 'x'.repeat(600 * 1024) } }), contentType: 'application/json' });
  check('errors', 'oversized body → 413', r.status === 413, `${r.status}`);
  r = await req('/api/admin/content/nonsense', A());
  check('validation', 'unknown content type → 404', r.status === 404, r.text);

  // Concurrency
  r = await req(`/api/admin/content/projects/${pid}`, { method: 'PUT', token: ownerToken(), body: { data: { ...project, name: 'Renamed' } } });
  check('crud', 'save without expected_updated_at → 428', r.status === 428, r.text);
  r = await req(`/api/admin/content/projects/${pid}`, { method: 'PUT', token: ownerToken(), body: { data: { ...project, name: 'Renamed' }, expected_updated_at: '2000-01-01T00:00:00.000Z' } });
  check('crud', 'save with stale version → 409 edit_conflict', r.status === 409 && r.json?.error?.code === 'edit_conflict', r.text);

  // XSS via highlights
  r = await req(`/api/admin/content/projects/${pid}`, {
    method: 'PUT', token: ownerToken(), body: {
      data: { ...project, name: 'Renamed', highlights: [{ label: 'Scope', style: 'default', body_html: 'Safe <strong>bold</strong><img src=x onerror=alert(1)><script>alert(2)</script><a href="javascript:alert(3)">link</a>' }] },
      expected_updated_at: projectUpdatedAt,
    },
  });
  const hl = r.json?.item?.highlights?.[0]?.body_html ?? '';
  check('xss', 'save draft → 200', r.status === 200 && r.json?.item?.name === 'Renamed', r.text);
  check('xss', '<script> removed', !/<script/i.test(hl), hl);
  check('xss', '<img onerror> removed (img not allowed inline)', !/onerror|<img/i.test(hl), hl);
  check('xss', 'javascript: href removed', !/javascript:/i.test(hl), hl);
  check('xss', 'safe markup kept', /<strong>bold<\/strong>/.test(hl), hl);
  check('xss', 'response lists what was removed', Object.keys(r.json?.sanitized ?? {}).length > 0, JSON.stringify(r.json?.sanitized));

  // Rich HTML (case study body) with SVG kept and attacks stripped
  const cs = {
    slug: 'case-study-99-test', number_label: '99', title: 'Test case study', body_html:
      '<div class="cs-diagram"><svg width="100%" viewBox="0 0 10 10"><defs><marker id="m1" refX="8" refY="5" orient="auto-start-reverse"><path d="M2 1L8 5" stroke="context-stroke"/></marker></defs>' +
      '<line x1="0" y1="0" x2="5" y2="5" marker-end="url(#m1)"/><text x="1" y="1" font-family="JetBrains Mono,monospace">ok</text></svg></div>' +
      '<div class="ebox" style="color:var(--ac)" onclick="steal()">Text</div><iframe src="https://evil.example"></iframe>' +
      '<a href="javascript:void(0)">x</a><div style="background:url(https://evil.example/x.png)">y</div><svg><foreignObject><script>alert(1)</script></foreignObject><use href="https://evil.example/s.svg#a"/></svg>',
    layout: 'standard', stylesheet: 'css/case-study.css', technologies: [{ name: 'Looker Studio', show_on_card: true, show_on_page: true }],
    seo: { seo_title: 'T', robots_index: true, robots_follow: true },
  };
  r = await req('/api/admin/content/case-studies', { method: 'POST', token: ownerToken(), body: { data: cs } });
  const body = r.json?.item?.body_html ?? '';
  check('xss', 'case study created', r.status === 201, r.text);
  check('xss', 'SVG diagram markup preserved', /<svg width="100%" viewBox="0 0 10 10">/.test(body) && /marker-end="url\(#m1\)"/.test(body) && /refX="8"/.test(body), body.slice(0, 300));
  check('xss', 'onclick handler stripped, safe style kept', !/onclick/i.test(body) && /style="color:var\(--ac\)"/.test(body), body);
  check('xss', 'iframe, foreignObject, script and <use> removed', !/<iframe|foreignobject|<script|<use/i.test(body), body);
  check('xss', 'external url() in style removed', !/evil\.example\/x\.png/.test(body), body);
  r = await req('/api/admin/content/case-studies', { method: 'POST', token: ownerToken(), body: { data: { ...cs, slug: 'cs-css', extra_css: 'body{background:url(https://evil.example/a.png)}' } } });
  check('xss', 'unsafe page CSS rejected → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/case-studies', { method: 'POST', token: ownerToken(), body: { data: { ...cs, slug: 'cs-css2', extra_css: '</style><script>alert(1)</script>' } } });
  check('xss', 'CSS breaking out of <style> rejected → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/case-studies', { method: 'POST', token: ownerToken(), body: { data: { ...cs, slug: 'cs-ld', seo: { jsonld_json: { '@context': 'https://schema.org', name: '</script><script>alert(1)</script>' } } } } });
  check('xss', 'JSON-LD containing </script> rejected → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/case-studies', { method: 'POST', token: ownerToken(), body: { data: { ...cs, slug: 'cs-canon', seo: { canonical_url: 'https://evil.example/page' } } } });
  check('seo', 'canonical URL on another domain rejected → 422', r.status === 422, r.text);

  // SQL injection attempts
  r = await req(`/api/admin/content/projects?q=${encodeURIComponent("' OR 1=1; DROP TABLE projects; --")}`, A());
  check('sqli', 'injection in search → 200, no matches', r.status === 200 && r.json?.total === 0, r.text);
  r = await req(`/api/admin/content/projects?q=${encodeURIComponent('%')}`, A());
  check('sqli', 'LIKE wildcard escaped (literal % matches nothing)', r.status === 200 && r.json?.total === 0, r.text);
  r = await req(`/api/admin/content/projects/${encodeURIComponent("x' OR '1'='1")}`, A());
  check('sqli', 'injection in id → 404', r.status === 404, r.text);
  r = await req('/api/admin/content/projects?status=draft', A());
  check('sqli', 'tables intact after attempts', r.status === 200 && r.json?.total >= 1, r.text);
  r = await req(`/api/admin/content/projects?status=${encodeURIComponent("draft' OR 1=1 --")}`, A());
  check('sqli', 'injection in status filter → 422', r.status === 422, r.text);

  // Homepage noindex guard
  r = await req('/api/admin/content/profile/profile', A());
  const prof = r.json?.item;
  check('seo', 'profile loads', r.status === 200 && prof?.full_name, r.text);
  const profData = { ...prof, seo: { ...(prof?.seo ?? {}), robots_index: false } };
  r = await req('/api/admin/content/profile/profile', { method: 'PUT', token: ownerToken(), body: { data: profData, expected_updated_at: prof?.updated_at } });
  check('seo', 'homepage noindex without confirmation → 422 confirmation_required', r.status === 422 && r.json?.error?.code === 'confirmation_required', r.text);
  r = await req('/api/admin/content/profile/profile', { method: 'PUT', token: ownerToken(), body: { data: profData, expected_updated_at: prof?.updated_at, confirmations: { home_noindex: 'yes' } } });
  check('seo', 'wrong confirmation phrase → still 422', r.status === 422, r.text);
  r = await req('/api/admin/content/profile/profile', { method: 'PUT', token: ownerToken(), body: { data: profData, expected_updated_at: prof?.updated_at, confirmations: { home_noindex: 'NOINDEX HOMEPAGE' } } });
  check('seo', 'exact confirmation phrase → 200', r.status === 200 && r.json?.item?.seo?.robots_index === 0, r.text);
  r = await req('/api/admin/content/profile/profile', { method: 'PUT', token: ownerToken(), body: { data: { ...prof, seo: { ...(prof?.seo ?? {}), robots_index: true } }, expected_updated_at: r.json?.item?.updated_at } });
  check('seo', 'restoring index needs no confirmation', r.status === 200 && r.json?.item?.seo?.robots_index === 1, r.text);
  r = await req('/api/admin/content/profile', { method: 'POST', token: ownerToken(), body: { data: prof } });
  check('crud', 'singleton (profile) cannot be created', r.status === 405, r.text);

  // Consultation (seeded from the live site)
  r = await req('/api/admin/content/consultation', A());
  check('consultation', 'two seeded services listed', r.status === 200 && r.json?.total === 2, r.text);
  const cid = r.json?.items?.find((i) => i.title === '1:1 Call Session')?.id;
  r = await req(`/api/admin/content/consultation/${cid}`, A());
  const usd = r.json?.item?.prices?.find((p) => p.country_code === 'US');
  check('consultation', '1:1 call: ₹500 / 30 min, 49 regional prices, US = $30', r.json?.item?.base_price === 500 && r.json?.item?.duration_label === '30 min' && r.json?.item?.prices?.length === 49 && usd?.amount === 30, JSON.stringify({ p: r.json?.item?.base_price, n: r.json?.item?.prices?.length, usd }));
  const consult = r.json?.item;
  r = await req(`/api/admin/content/consultation/${cid}`, { method: 'PUT', token: ownerToken(), body: { data: { ...consult, prices: [...consult.prices, { ...usd }] }, expected_updated_at: consult.updated_at } });
  check('consultation', 'duplicate country price rejected → 422', r.status === 422, r.text);
  r = await req(`/api/admin/content/consultation/${cid}`, { method: 'PUT', token: ownerToken(), body: { data: { ...consult, base_price: -5 }, expected_updated_at: consult.updated_at } });
  check('consultation', 'negative price rejected → 422', r.status === 422, r.text);
  r = await req(`/api/admin/content/consultation/${cid}`, { method: 'PUT', token: ownerToken(), body: { data: { ...consult, base_price: 600 }, expected_updated_at: consult.updated_at } });
  check('consultation', 'price change saved as draft only (status unchanged)', r.status === 200 && r.json?.item?.base_price === 600 && r.json?.item?.status === 'draft', r.text);

  // Draft revisions
  const revs = d1rows(`SELECT kind, count(*) AS n FROM content_revisions WHERE entity_id = '${pid}' GROUP BY kind`);
  check('revisions', 'draft checkpoints recorded on save', revs.some((x) => x.kind === 'draft' && x.n >= 2), JSON.stringify(revs));
  check('revisions', 'no publish snapshot created by saving', !revs.some((x) => x.kind === 'publish'), JSON.stringify(revs));

  // Delete rules
  r = await req(`/api/admin/content/projects/${pid}`, { method: 'DELETE', token: ownerToken(), body: {} });
  check('crud', 'delete without confirmation → 422', r.status === 422, r.text);
  r = await req('/api/admin/content/projects/fixture-published', { method: 'DELETE', token: ownerToken(), body: { confirm: true } });
  check('crud', 'delete of a published item → 409 unpublish_first', r.status === 409 && r.json?.error?.code === 'unpublish_first', r.text);
  r = await req(`/api/admin/content/projects/${pid}`, { method: 'DELETE', token: ownerToken(), body: { confirm: true } });
  check('crud', 'delete draft with confirmation → 200', r.status === 200, r.text);
  r = await req(`/api/admin/content/projects/${pid}`, A());
  check('crud', 'deleted item no longer returned', r.status === 404, r.text);

  // ---------------- Public endpoints ----------------
  r = await req('/');
  check('public', 'homepage still served without login', r.status === 200 && /I build<br\/><span class="dm">the systems/.test(r.text), `${r.status}`);
  r = await req('/case-study-04-master-decision-board');
  check('public', 'case study page still served', r.status === 200 && /Master Decision Board/.test(r.text), `${r.status}`);
  for (const p of ['/api/enquiries', '/api/content/projects', '/api/admin', '/api/drafts']) {
    r = await req(p);
    check('public', `GET ${p} exposes nothing`, (r.status === 404 || r.status === 401) && !/fixture|Test Project|@example/.test(r.text), `${r.status} ${r.text.slice(0, 100)}`);
  }

  const msg = { name: 'Visitor', email: 'visitor@example.org', subject: 'Consultation', message: 'Hello there', source_path: '/' };
  r = await req('/api/contact', { method: 'POST', body: msg, csrf: false });
  check('contact', 'valid submission → 201 {ok:true} only', r.status === 201 && JSON.stringify(r.json) === '{"ok":true}', r.text);
  r = await req('/api/contact');
  check('contact', 'GET /api/contact → 405', r.status === 405, r.text);
  r = await req('/api/contact', { method: 'POST', body: msg, csrf: false, origin: 'https://evil.example' });
  check('contact', 'cross-site submission → 403', r.status === 403, r.text);
  r = await req('/api/contact', { method: 'POST', body: { ...msg, email: 'not-an-email' }, csrf: false });
  check('contact', 'invalid email → 422', r.status === 422, r.text);
  r = await req('/api/contact', { method: 'POST', body: { ...msg, name: 'Bot', botcheck: true }, csrf: false });
  check('contact', 'honeypot submission answered like success', r.status === 201, r.text);
  // Counted so far: valid, invalid email, honeypot (cross-site and GET are rejected before counting).
  r = await req('/api/contact', { method: 'POST', body: msg, csrf: false });
  check('contact', '4th submission in window still accepted', r.status === 201, r.text);
  r = await req('/api/contact', { method: 'POST', body: msg, csrf: false });
  check('contact', '5th submission in window still accepted', r.status === 201, r.text);
  r = await req('/api/contact', { method: 'POST', body: msg, csrf: false });
  check('contact', 'rate limit: 6th request in 10 min → 429', r.status === 429 && r.json?.error?.code === 'rate_limited', `${r.status} ${r.text}`);

  // ---------------- Enquiry management ----------------
  r = await req('/api/admin/enquiries');
  check('enquiries', 'list without token → 401', r.status === 401, r.status);
  r = await req('/api/admin/enquiries', A());
  check('enquiries', 'list shows real enquiry, hides spam', r.status === 200 && r.json?.items?.some((e) => e.name === 'Visitor') && !r.json?.items?.some((e) => e.name === 'Bot'), r.text);
  const eid = r.json?.items?.find((e) => e.name === 'Visitor')?.id;
  r = await req('/api/admin/enquiries?status=spam', A());
  check('enquiries', 'spam folder holds honeypot entry', r.json?.items?.some((e) => e.name === 'Bot'), r.text);
  r = await req(`/api/admin/enquiries/${eid}`, { method: 'PATCH', token: ownerToken(), body: { status: 'read' } });
  check('enquiries', 'mark as read', r.status === 200, r.text);
  r = await req(`/api/admin/enquiries/${eid}`, { method: 'PATCH', token: ownerToken(), body: { status: 'archived' } });
  check('enquiries', 'archive', r.status === 200, r.text);
  r = await req(`/api/admin/enquiries/${eid}`, { method: 'PATCH', token: ownerToken(), body: { status: 'deleted' } });
  check('enquiries', 'invalid status → 422', r.status === 422, r.text);
  r = await req(`/api/admin/enquiries/${eid}`, { method: 'DELETE', token: ownerToken(), body: { confirm: true } });
  check('enquiries', 'delete without typed DELETE → 422', r.status === 422, r.text);
  r = await req(`/api/admin/enquiries/${eid}`, { method: 'DELETE', token: ownerToken(), body: { confirm: 'DELETE' } });
  check('enquiries', 'delete with confirmation → 200', r.status === 200, r.text);
  r = await req(`/api/admin/enquiries/${eid}`, A());
  check('enquiries', 'deleted enquiry gone', r.status === 404, r.text);

  // ---------------- Overview and audit ----------------
  r = await req('/api/admin/overview', A());
  check('overview', 'overview returns content counts and enquiries', r.status === 200 && r.json?.content?.consultation?.total === 2 && Array.isArray(r.json?.recent_edits), r.text.slice(0, 200));
  check('overview', 'no traffic/visitor metrics invented', !/visitor|pageview|traffic|sessions/i.test(r.text.replace(/"Visitor"/g, '')), r.text.slice(0, 200));
  r = await req('/api/admin/audit?limit=100', A());
  const actions = new Set((r.json?.items ?? []).map((i) => i.action));
  check('audit', 'audit log records create, update, delete and enquiry actions', ['create', 'update', 'delete', 'enquiry_update', 'enquiry_delete'].every((a) => actions.has(a)), [...actions].join(','));
  const ipStored = d1rows('SELECT ip_hash FROM enquiries LIMIT 1')[0]?.ip_hash ?? '';
  check('privacy', 'IP addresses stored only as salted hashes', /^[0-9a-f]{32}$/.test(ipStored) && !/127\.0\.0\.1/.test(ipStored), ipStored);

  // ---------------- Auth-failure throttling ----------------
  let last;
  for (let i = 0; i < 32; i++) last = await req('/api/admin/me', { token: 'bad.token.value' });
  check('ratelimit', 'repeated failed sign-ins → 429', last.status === 429, `${last.status}`);
}

async function runProdLikeChecks() {
  d1("DELETE FROM rate_limits");
  // Same code, but ENVIRONMENT=production: the dev test keys must NOT be trusted,
  // and real keys would be fetched from the Access team domain instead.
  const proc = startServer(PROD_PORT, ['--binding', 'ENVIRONMENT=production']);
  try {
    await waitReady(PROD_PORT, proc);
    const base = `http://127.0.0.1:${PROD_PORT}`;
    const r = await req('/api/admin/me', { token: ownerToken(), base });
    check('prod-mode', 'dev-signed token rejected when ENVIRONMENT=production', r.status === 401 || r.status === 503, `${r.status} ${r.text}`);
    const r2 = await req('/admin', { token: ownerToken(), base });
    check('prod-mode', '/admin rejects dev-signed token in production mode', r2.status !== 200, `${r2.status}`);
  } finally {
    proc.kill();
  }
}

// ---------------------------------------------------------------------------
async function main() {
  process.env.CI = '1';
  rmSync('.wrangler/state', { recursive: true, force: true });
  writeFileSync('.dev.vars', devVars());
  execFileSync('node', ['scripts/build.mjs'], { stdio: 'inherit' });
  execFileSync('node', [...WRANGLER, 'd1', 'migrations', 'apply', 'portfolio-cms', '--local'], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  execFileSync('node', ['scripts/seed-consultation.mjs'], { stdio: 'ignore' });
  execFileSync('node', [...WRANGLER, 'd1', 'execute', 'portfolio-cms', '--local', '--file', 'seeds/0002_consultation.sql'], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  // Fixtures: a minimal profile, a deactivated admin, and a "published" project.
  d1(`INSERT INTO profile (id, full_name, professional_title, hero_headline_html, hero_intro, updated_at) VALUES ('profile', 'Test Name', 'Test Title', 'I build', 'Intro', '2026-01-01T00:00:00.000Z');
      INSERT INTO admin_users (id, email, is_active) VALUES ('inactive', '${INACTIVE}', 0);
      INSERT INTO projects (id, slug, name, project_group, category_label, description, status, published_at) VALUES ('fixture-published', 'fixture', 'fixture', 'freelance', 'x', 'x', 'published', '2026-01-01T00:00:00.000Z');`);

  const proc = startServer(PORT);
  try {
    await waitReady(PORT, proc);
    await run();
    const errs = proc.getLog().split(/\n/).filter((l) => /Error|error:/.test(l) && !/rate_limited/.test(l));
    if (errs.length) console.log(`\nserver errors:\n${errs.slice(0, 15).join("\n")}`);
  } catch (e) {
    console.error(e);
    console.error(proc.getLog().slice(-3000));
    process.exitCode = 1;
  } finally {
    proc.kill();
  }
  await runProdLikeChecks();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  writeFileSync('scripts/.last-test-stage4.json', JSON.stringify(results, null, 2));
  if (failed.length) process.exitCode = 1;
  rmSync('.dev.vars', { force: true });
}

main();
