import type { Env } from '../_lib/env';
import { errorResponse, HttpError, json, SECURITY_HEADERS } from '../_lib/http';
import { loadPublished, loadSettings } from '../_lib/render/data';
import { pricingFor, visitorCountry } from '../_lib/render/site';

/**
 * Public, read-only: the published consultation prices for the visitor's country
 * (from Cloudflare's own geolocation; no third-party lookup). js/main.js applies
 * them to the price elements. Only published content is ever returned.
 */
const HEADERS = { ...SECURITY_HEADERS, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const requestId = crypto.randomUUID();
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');
    const settings = await loadSettings(env);
    const data = await loadPublished(env, settings.siteName);
    const country = visitorCountry(request, env, new URL(request.url).searchParams.get('country'));
    return json(pricingFor(data, country), 200, HEADERS);
  } catch (err) {
    return errorResponse(err, requestId, HEADERS);
  }
};
