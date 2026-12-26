import type { Env, RequestData } from '../../../../_lib/env';
import { HttpError, json, readJson } from '../../../../_lib/http';
import { getResource } from '../../../../_lib/resources';
import { createDraft, listDocuments } from '../../../../_lib/content';
import { parsePaging } from '../../../../_lib/validate';

const STATUSES = new Set(['draft', 'published', 'unpublished', 'pending']);

function resourceFrom(params: Record<string, string | string[]>) {
  const res = getResource(String(params.type));
  if (!res) throw new HttpError(404, 'not_found', 'Unknown content type.');
  return res;
}

/** GET /api/admin/content/:type?status=&q=&sort=&dir=asc|desc&page=&limit= */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ request, env, params }) => {
  const res = resourceFrom(params);
  const url = new URL(request.url);
  const { limit, page, offset } = parsePaging(url);
  const status = url.searchParams.get('status');
  if (status && !STATUSES.has(status)) throw new HttpError(422, 'validation_failed', 'Unknown status filter.');
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100) || null;
  const sort = url.searchParams.get('sort');
  const dir = url.searchParams.get('dir');
  const { items, total } = await listDocuments(env, res, { status, q, limit, offset, sort, dir });
  return json({ items, total, page, limit });
};

/** POST /api/admin/content/:type  body: { data: {...} } */
export const onRequestPost: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const res = resourceFrom(params);
  const body = await readJson<{ data?: unknown }>(request, 512 * 1024);
  const out = await createDraft(env, res, body?.data, data.admin!, { ipHash: data.ipHash as string });
  return json({ item: out.doc, sanitized: out.sanitized }, 201);
};
