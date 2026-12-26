import type { Env, RequestData } from '../_lib/env';

/**
 * Serves the admin single-page app for /admin and any client-side route under
 * it. Runs only after _middleware has verified the admin identity.
 * Real files (JS/CSS bundles under /admin/assets/) are served as-is.
 */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env }) => {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/admin/assets/')) return env.ASSETS.fetch(request);
  return env.ASSETS.fetch(new Request(new URL('/admin/', url.origin), { method: 'GET' }));
};
