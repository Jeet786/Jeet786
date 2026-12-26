import type { Env, RequestData } from '../../../../../_lib/env';
import { json, readJson } from '../../../../../_lib/http';
import { unpublish } from '../../../../../_lib/publish';
import { target } from '../../../../../_lib/target';

/** POST: remove this item from the live site. Body: { confirm: true, expected_updated_at, note? } */
export const onRequestPost: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const { res, id } = target(params);
  const body = await readJson<{ confirm?: unknown; expected_updated_at?: unknown; note?: unknown }>(request, 8 * 1024);
  return json(await unpublish(env, res, id, data.admin!, {
    confirm: body?.confirm,
    expectedUpdatedAt: typeof body?.expected_updated_at === 'string' ? body.expected_updated_at : null,
    note: typeof body?.note === 'string' ? body.note : null,
    ipHash: data.ipHash as string,
  }));
};
