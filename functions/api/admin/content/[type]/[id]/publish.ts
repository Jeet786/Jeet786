import type { Env, RequestData } from '../../../../../_lib/env';
import { json, readJson } from '../../../../../_lib/http';
import { publish, publishPreview } from '../../../../../_lib/publish';
import { target } from '../../../../../_lib/target';

/** GET: what publishing would change on the live site (diff, required confirmations, blockers). */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env, params }) => {
  const { res, id } = target(params);
  return json(await publishPreview(env, res, id));
};

/**
 * POST: publish the CURRENT SAVED DRAFT of this one item.
 * Body: { confirm: true, expected_updated_at, confirmations?: { price_change?: true, home_noindex?: phrase }, note? }
 */
export const onRequestPost: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const { res, id } = target(params);
  const body = await readJson<{ confirm?: unknown; expected_updated_at?: unknown; confirmations?: unknown; note?: unknown }>(request, 8 * 1024);
  return json(await publish(env, res, id, data.admin!, {
    confirm: body?.confirm,
    expectedUpdatedAt: typeof body?.expected_updated_at === 'string' ? body.expected_updated_at : null,
    confirmations: body?.confirmations && typeof body.confirmations === 'object' ? body.confirmations as Record<string, unknown> : {},
    note: typeof body?.note === 'string' ? body.note : null,
    ipHash: data.ipHash as string,
  }));
};
