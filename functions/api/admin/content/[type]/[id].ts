import type { Env, RequestData } from '../../../../_lib/env';
import { HttpError, json, readJson } from '../../../../_lib/http';
import { getResource } from '../../../../_lib/resources';
import { deleteDraft, loadDocument, saveDraft } from '../../../../_lib/content';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function target(params: Record<string, string | string[]>) {
  const res = getResource(String(params.type));
  const id = String(params.id);
  if (!res || !ID.test(id)) throw new HttpError(404, 'not_found', 'Item not found.');
  return { res, id };
}

/** GET: the current DRAFT document (admin only). */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env, params }) => {
  const { res, id } = target(params);
  const doc = await loadDocument(env, res, id);
  if (!doc) throw new HttpError(404, 'not_found', 'Item not found.');
  return json({ item: doc });
};

/**
 * PUT: save draft. Body: { data, expected_updated_at, confirmations? }
 * Saving never changes the public website.
 */
export const onRequestPut: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const { res, id } = target(params);
  const body = await readJson<{ data?: unknown; expected_updated_at?: string; confirmations?: Record<string, unknown> }>(request, 512 * 1024);
  const out = await saveDraft(env, res, id, body?.data, data.admin!, {
    expectedUpdatedAt: typeof body?.expected_updated_at === 'string' ? body.expected_updated_at : null,
    confirmations: body?.confirmations && typeof body.confirmations === 'object' ? body.confirmations : {},
    ipHash: data.ipHash as string,
  });
  return json({ item: out.doc, sanitized: out.sanitized });
};

/** DELETE: soft delete. Body: { confirm: true }. Published items must be unpublished first. */
export const onRequestDelete: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const { res, id } = target(params);
  const body = await readJson<{ confirm?: unknown }>(request, 1024);
  if (body?.confirm !== true) throw new HttpError(422, 'confirmation_required', 'Deletion must be confirmed.');
  await deleteDraft(env, res, id, data.admin!, data.ipHash as string);
  return json({ ok: true });
};
