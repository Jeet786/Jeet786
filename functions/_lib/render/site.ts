import type { Env } from '../env';
import { SECURITY_HEADERS } from '../http';
import { isLiveMedia, safeFilename } from '../media';
import { MANAGED_SLUGS, PASSTHROUGH_SLUGS } from '../../_generated/fixed';
import { loadPublished, type MediaRow, type SiteData, type SiteSettings } from './data';
import { basePrice, canRenderHome, caseStudyUrl, renderCaseStudy, renderHome, renderNotFound, SITE_URL, type RenderContext } from './pages';
import { formatAmount, has, str } from './html';

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Routing (shared by the public site and the private preview)
// ---------------------------------------------------------------------------

export type Route =
  | { kind: 'home'; known: boolean }
  | { kind: 'case'; cs: Row }
  | { kind: 'redirect'; to: string }
  | { kind: 'notfound' }
  | { kind: 'static' };

const SLUG_PATH = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)(\.html)?(\/)?$/;

/**
 * Maps a path to what is served. Mirrors the static site's behaviour:
 * /index.html and *.html redirect (307) to the clean URL, unknown URLs show the
 * homepage. Unpublished or removed case studies return 404.
 */
export async function resolve(d: SiteData, pathname: string, wasPublished: (slug: string) => Promise<boolean>): Promise<Route> {
  if (pathname === '/' || pathname === '') return { kind: 'home', known: true };
  if (pathname === '/index.html' || pathname === '/index') return { kind: 'redirect', to: '/' };
  const raw = pathname.replace(/^\//, '').replace(/\.html$/, '').replace(/\/$/, '');
  if (PASSTHROUGH_SLUGS.includes(raw)) return { kind: 'static' };
  const m = SLUG_PATH.exec(pathname);
  if (!m) return { kind: 'home', known: false };
  const slug = m[1];
  const cs = d.caseStudies.find((c) => c.slug === slug);
  if (cs) return m[2] || m[3] ? { kind: 'redirect', to: `/${slug}` } : { kind: 'case', cs };
  if (MANAGED_SLUGS.includes(slug) || await wasPublished(slug)) return { kind: 'notfound' };
  return { kind: 'home', known: false };
}

export function render(ctx: RenderContext, route: Route): { status: number; html: string } | null {
  if (route.kind === 'home') return canRenderHome(ctx.data) ? { status: 200, html: renderHome(ctx) } : null;
  if (route.kind === 'case') return { status: 200, html: renderCaseStudy(ctx, route.cs) };
  if (route.kind === 'notfound') return { status: 404, html: renderNotFound(ctx) };
  return null;
}

// ---------------------------------------------------------------------------
// Media URLs
// ---------------------------------------------------------------------------

export function publicMediaPath(m: MediaRow): string {
  if (!m.r2_key) return m.legacy_path ?? '';
  return `/media/${m.id}/${m.sha256.slice(0, 12)}/${encodeURIComponent(safeFilename(m.original_filename))}`;
}

export function publicContext(data: SiteData): RenderContext {
  return {
    data,
    mediaSrc: publicMediaPath,
    mediaAbs: (m) => (m.r2_key ? `${SITE_URL}${publicMediaPath(m)}` : `${SITE_URL}/${m.legacy_path}`),
  };
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const HTML_HEADERS: Record<string, string> = {
  ...SECURITY_HEADERS,
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'public, max-age=0, must-revalidate',
};

function respond(request: Request, body: string | null, status: number, headers: Record<string, string>): Response {
  return new Response(request.method === 'HEAD' ? null : body, { status, headers });
}

function redirect(url: URL, to: string): Response {
  return new Response(null, { status: 307, headers: { ...SECURITY_HEADERS, Location: `${to}${url.search}`, 'Cache-Control': 'public, max-age=0, must-revalidate' } });
}

const cacheKey = (url: URL, version: number, key: string) => new Request(`${url.origin}/__cms/v${version}/${encodeURIComponent(key)}`);

async function cacheGet(req: Request): Promise<Response | undefined> {
  try { return await caches.default.match(req); } catch { return undefined; }
}
async function cachePut(waitUntil: (p: Promise<unknown>) => void, req: Request, body: string, status: number, type: string) {
  try {
    waitUntil(caches.default.put(req, new Response(body, { status, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000' } })));
  } catch { /* the Cache API is unavailable on *.pages.dev: render every time */ }
}

/** A public page in "cms" mode. Rendered from published snapshots, cached per publish_version. */
export async function servePage(env: Env, request: Request, settings: SiteSettings, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(request.url);
  const key = cacheKey(url, settings.publishVersion, url.pathname);
  const hit = await cacheGet(key);
  if (hit) {
    return respond(request, await hit.text(), hit.status, { ...HTML_HEADERS, 'X-CMS-Render': 'hit', 'X-Robots-Tag': hit.status === 404 ? 'noindex' : 'all' });
  }
  const data = await loadPublished(env, settings.siteName);
  const route = await resolve(data, url.pathname, async (slug) =>
    !!(await env.DB.prepare('SELECT 1 AS x FROM case_studies WHERE slug = ? AND published_revision_id IS NOT NULL').bind(slug).first()));
  if (route.kind === 'redirect') return redirect(url, route.to);
  if (route.kind === 'static') return env.ASSETS.fetch(request);
  const out = render(publicContext(data), route);
  if (!out) return env.ASSETS.fetch(request); // nothing published to render: the static site stays up
  // Unknown paths render the homepage; they are not cached individually.
  if (route.kind !== 'home' || route.known) await cachePut(waitUntil, key, out.html, out.status, 'text/html; charset=utf-8');
  return respond(request, out.html, out.status, { ...HTML_HEADERS, 'X-CMS-Render': 'miss', 'X-Robots-Tag': out.status === 404 ? 'noindex' : 'all' });
}

// ---------------------------------------------------------------------------
// Consultation pricing (the CMS is the only source)
// ---------------------------------------------------------------------------

export interface Pricing {
  country: string | null;
  subtitle_template: string | null;
  cards: { slug: string; duration: string; is_base: boolean; price: { symbol: string; code: string; amount: number; locale: string } }[];
}

export function pricingFor(d: SiteData, country: string | null): Pricing {
  const section = d.sections.consultation;
  const visible = section && section.is_visible !== 0;
  const extra = (section?.extra_json && typeof section.extra_json === 'object' ? section.extra_json : {}) as Row;
  const cards = visible ? d.consultation.filter((c) => c.is_visible !== 0) : [];
  return {
    country,
    subtitle_template: has(extra.subtitle_template) ? str(extra.subtitle_template) : null,
    cards: cards.map((c) => {
      const local = country ? (Array.isArray(c.prices) ? (c.prices as Row[]) : []).find((p) => p.country_code === country) : undefined;
      return {
        slug: str(c.slug),
        duration: str(c.duration_label),
        is_base: !local,
        price: local
          ? { symbol: str(local.currency_symbol), code: str(local.currency_code), amount: Number(local.amount), locale: str(local.locale) }
          : { symbol: str(c.base_currency_symbol), code: str(c.base_currency), amount: Number(c.base_price), locale: str(c.base_locale) || 'en-IN' },
      };
    }),
  };
}

export function visitorCountry(request: Request, env: Env, override?: string | null): string | null {
  const dev = env.ENVIRONMENT === 'development' && override;
  const raw = dev ? override : (request as Request & { cf?: { country?: string } }).cf?.country;
  return typeof raw === 'string' && /^[A-Z]{2}$/.test(raw.toUpperCase()) && raw.toUpperCase() !== 'XX' && raw.toUpperCase() !== 'T1' ? raw.toUpperCase() : null;
}

export { basePrice, formatAmount };

// ---------------------------------------------------------------------------
// robots.txt and sitemap.xml
// ---------------------------------------------------------------------------

export function robotsTxt(): string {
  return `User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/

Sitemap: ${SITE_URL}/sitemap.xml
`;
}

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The sitemap lists the pages a visitor can open. In "cms" mode: the homepage and
 * every published case study that allows indexing, with lastmod = the time the
 * page's rendered content last changed (tracked by content hash, so a publish
 * that does not change a page leaves its lastmod alone). In "static" mode: the
 * static pages, without lastmod.
 */
export async function sitemapXml(env: Env, settings: SiteSettings): Promise<string> {
  let entries: { loc: string; lastmod?: string }[];
  if (settings.renderMode !== 'cms') {
    entries = [{ loc: `${SITE_URL}/` }, ...MANAGED_SLUGS.map((s) => ({ loc: `${SITE_URL}/${s}` }))];
  } else {
    const d = await loadPublished(env, settings.siteName);
    const ctx = publicContext(d);
    const pages: { loc: string; html: string }[] = [];
    const indexable = (seo: unknown) => !(seo && typeof seo === 'object' && (seo as Row).robots_index === 0);
    const canonical = (seo: unknown, fallback: string) => (seo && typeof seo === 'object' && has((seo as Row).canonical_url) ? str((seo as Row).canonical_url) : fallback);
    if (canRenderHome(d) && indexable(d.profile!.seo)) pages.push({ loc: canonical(d.profile!.seo, `${SITE_URL}/`), html: renderHome(ctx) });
    for (const cs of d.caseStudies) {
      if (indexable(cs.seo)) pages.push({ loc: canonical(cs.seo, caseStudyUrl(str(cs.slug))), html: renderCaseStudy(ctx, cs) });
    }
    const stored = await env.DB.prepare("SELECT value_json FROM site_settings WHERE key = 'sitemap.lastmod'").first<{ value_json: string }>();
    let map: Record<string, { hash: string; lastmod: string }> = {};
    try { map = stored ? JSON.parse(stored.value_json) : {}; } catch { map = {}; }
    const when = (settings.publishedAt ?? new Date().toISOString()).replace(/\.\d+Z$/, 'Z');
    let changed = false;
    const seen = new Set<string>();
    entries = [];
    for (const p of pages) {
      if (seen.has(p.loc)) continue;
      seen.add(p.loc);
      const h = await sha(p.html);
      if (map[p.loc]?.hash !== h) { map[p.loc] = { hash: h, lastmod: when }; changed = true; }
      entries.push({ loc: p.loc, lastmod: map[p.loc].lastmod });
    }
    if (changed) {
      await env.DB.prepare(
        "INSERT INTO site_settings (key, value_json, updated_at) VALUES ('sitemap.lastmod', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      ).bind(JSON.stringify(map), new Date().toISOString()).run();
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `  <url>\n    <loc>${xmlEsc(e.loc)}</loc>${e.lastmod ? `\n    <lastmod>${e.lastmod}</lastmod>` : ''}\n  </url>`).join('\n')}
</urlset>
`;
}

export async function serveSitemap(env: Env, request: Request, settings: SiteSettings, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(request.url);
  const headers = { ...SECURITY_HEADERS, 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate' };
  const key = cacheKey(url, settings.publishVersion, `sitemap:${settings.renderMode}`);
  const hit = await cacheGet(key);
  if (hit) return respond(request, await hit.text(), 200, headers);
  const xml = await sitemapXml(env, settings);
  await cachePut(waitUntil, key, xml, 200, headers['Content-Type']);
  return respond(request, xml, 200, headers);
}

// ---------------------------------------------------------------------------
// Uploaded media: public only while live content uses it
// ---------------------------------------------------------------------------

const MEDIA_PATH = /^\/media\/([A-Za-z0-9_-]{1,64})\/([a-f0-9]{12})\/[^/]{1,200}$/;

export async function serveMedia(env: Env, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const notFound = () => new Response('Not found.', { status: 404, headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const m = MEDIA_PATH.exec(url.pathname);
  if (!m || !env.MEDIA) return notFound();
  const row = await env.DB.prepare('SELECT id, r2_key, legacy_path, sha256, original_filename, mime_type, width, height, alt_text FROM media WHERE id = ? AND deleted_at IS NULL AND r2_key IS NOT NULL')
    .bind(m[1]).first<MediaRow>();
  if (!row || !(await isLiveMedia(env, row.id))) return notFound();
  if (row.sha256.slice(0, 12) !== m[2]) {
    return new Response(null, { status: 302, headers: { ...SECURITY_HEADERS, Location: publicMediaPath(row), 'Cache-Control': 'no-store' } });
  }
  const obj = await env.MEDIA.get(row.r2_key!);
  if (!obj) return notFound();
  return new Response(request.method === 'HEAD' ? null : obj.body, {
    headers: {
      ...SECURITY_HEADERS,
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Type': row.mime_type,
      'Content-Length': String(obj.size),
      'Content-Disposition': `inline; filename="${safeFilename(row.original_filename).replace(/"/g, '')}"`,
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: `"${row.sha256.slice(0, 32)}"`,
    },
  });
}
