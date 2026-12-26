import type { Env, RequestData } from '../../_lib/env';
import { HttpError, json } from '../../_lib/http';
import { RESOURCES } from '../../_lib/resources';
import { loadPreview, loadSettings, PUBLIC_TYPES } from '../../_lib/render/data';
import { pricingFor, render, resolve, visitorCountry } from '../../_lib/render/site';
import { SITE_URL } from '../../_lib/render/pages';

/**
 * Private preview of the public site (admin only: _middleware verifies the
 * Access identity first and marks every response no-store and noindex).
 *
 *   /admin/preview/<page>?mode=drafts            every current draft
 *   /admin/preview/<page>?mode=published         exactly what "cms" mode shows the public
 *   /admin/preview/<page>?item=<type>:<id>       the live site with one item's draft in place
 *   &country=US                                  consultation prices for a country
 *
 * The choice is remembered in a cookie scoped to /admin/preview, so links inside
 * the preview stay in the same preview.
 */
const BASE = '/admin/preview';
const COOKIE = 'cms_preview';

interface Choice { mode: 'drafts' | 'published' | 'item'; item?: { type: string; id: string }; country?: string }

function parseChoice(raw: string | null): Choice | null {
  if (!raw) return null;
  const [mode, item, country] = raw.split('|');
  if (mode !== 'drafts' && mode !== 'published' && mode !== 'item') return null;
  const c: Choice = { mode };
  if (mode === 'item') {
    const m = /^([a-z-]+):([A-Za-z0-9_-]{1,64})$/.exec(item ?? '');
    if (!m || !PUBLIC_TYPES.includes(m[1]) || !RESOURCES[m[1]]) return null;
    c.item = { type: m[1], id: m[2] };
  }
  if (country && /^[A-Z]{2}$/.test(country)) c.country = country;
  return c;
}

function choiceFrom(url: URL, request: Request): { choice: Choice; setCookie: boolean } {
  const q = url.searchParams;
  if (q.has('mode') || q.has('item') || q.has('country')) {
    const item = q.get('item');
    const mode = item ? 'item' : q.get('mode') ?? 'drafts';
    const c = parseChoice(`${mode}|${item ?? ''}|${(q.get('country') ?? '').toUpperCase()}`);
    if (!c) throw new HttpError(400, 'bad_preview', 'Unknown preview option.');
    return { choice: c, setCookie: true };
  }
  const cookie = (request.headers.get('Cookie') ?? '').split(/;\s*/).find((x) => x.startsWith(`${COOKIE}=`));
  const c = parseChoice(cookie ? decodeURIComponent(cookie.slice(COOKIE.length + 1)) : null);
  return { choice: c ?? { mode: 'drafts' }, setCookie: false };
}

function label(c: Choice): string {
  if (c.mode === 'published') return 'published content, as the public sees it once the CMS is live';
  if (c.mode === 'item') return `the draft of ${c.item!.type.replace('-', ' ').replace(/s$/, '')} "${c.item!.id}" on top of the published site`;
  return 'all current drafts';
}

export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env }) => {
  const url = new URL(request.url);
  const rest = url.pathname.slice(BASE.length) || '/';
  if (/^\/(css|js|images)\//.test(rest)) return env.ASSETS.fetch(new Request(new URL(rest, url.origin)));

  let parsed: ReturnType<typeof choiceFrom>;
  try { parsed = choiceFrom(url, request); } catch (err) {
    if (err instanceof HttpError) return new Response(err.message, { status: err.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    throw err;
  }
  const { choice, setCookie } = parsed;
  const settings = await loadSettings(env);
  const data = await loadPreview(env, settings.siteName, choice.mode, choice.item);
  const cookieHeaders: Record<string, string> = setCookie
    ? { 'Set-Cookie': `${COOKIE}=${encodeURIComponent(`${choice.mode}|${choice.item ? `${choice.item.type}:${choice.item.id}` : ''}|${choice.country ?? ''}`)}; Path=${BASE}; HttpOnly; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}` }
    : {};

  if (rest === '/api/consultation-pricing') {
    return json(pricingFor(data, choice.country ?? visitorCountry(request, env, null)), 200, cookieHeaders);
  }

  const route = await resolve(data, rest, async () => false);
  if (route.kind === 'redirect') {
    return new Response(null, { status: 307, headers: { Location: `${BASE}${route.to}${url.search}`, ...cookieHeaders } });
  }
  if (route.kind === 'static') return env.ASSETS.fetch(new Request(new URL(rest, url.origin)));
  const out = render({
    data,
    mediaSrc: (m) => (m.r2_key ? `/api/admin/media/${m.id}/file` : m.legacy_path ?? ''),
    mediaAbs: (m) => (m.r2_key ? `${SITE_URL}/media/${m.id}` : `${SITE_URL}/${m.legacy_path}`),
    preview: label(choice),
  }, route);
  if (!out) {
    return new Response('<!DOCTYPE html><meta charset="utf-8"><title>Preview</title><p style="font-family:system-ui;padding:2rem">Nothing to preview yet: the profile has no content in this preview mode.</p>', {
      status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', ...cookieHeaders },
    });
  }
  return new Response(out.html, { status: out.status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...cookieHeaders } });
};
