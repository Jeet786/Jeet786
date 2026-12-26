import type { Env } from './_lib/env';
import { SECURITY_HEADERS } from './_lib/http';
import { loadSettings } from './_lib/render/data';
import { robotsTxt, serveMedia, servePage, serveSitemap } from './_lib/render/site';

/**
 * Public site. dist/_routes.json keeps css/, js/ and images/ away from this
 * Function, so they are always served directly as static files.
 *
 *  - "static" render mode (the default): every page is the static file, exactly as before.
 *  - "cms" render mode: pages are rendered from published content only.
 * If anything fails while rendering, the static site is served instead.
 */
export const onRequest: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return env.ASSETS.fetch(request);
  const url = new URL(request.url);
  try {
    if (url.pathname === '/robots.txt') {
      return new Response(request.method === 'HEAD' ? null : robotsTxt(), {
        headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
    }
    if (url.pathname.startsWith('/media/')) return await serveMedia(env, request);
    const settings = await loadSettings(env);
    if (url.pathname === '/sitemap.xml') return await serveSitemap(env, request, settings, waitUntil);
    if (settings.renderMode !== 'cms') return env.ASSETS.fetch(request);
    return await servePage(env, request, settings, waitUntil);
  } catch (err) {
    console.error('public render failed; serving the static site', err instanceof Error ? err.message : err);
    if (url.pathname.startsWith('/media/') || url.pathname === '/sitemap.xml') {
      return new Response('Temporarily unavailable.', { status: 503, headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '60' } });
    }
    return env.ASSETS.fetch(request);
  }
};
