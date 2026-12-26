import type { Env, RequestData } from '../../../../../_lib/env';
import { json, readJson } from '../../../../../_lib/http';
import { rollback } from '../../../../../_lib/publish';
import { target } from '../../../../../_lib/target';

/**
 * POST: make an earlier published version live again, and restore the draft to it.
 * Body: { revision_id, confirm: true, expected_updated_at, discard_draft_changes?, confirmations?, note? }
 */
export const onRequestPost: PagesFunction<Env, string, RequestData> = async ({ request, env, params, data }) => {
  const { res, id } = target(params);
  const body = await readJson<{ revision_id?: unknown; confirm?: unknown; expected_updated_at?: unknown; discard_draft_changes?: unknown; confirmations?: unknown; note?: unknown }>(request, 8 * 1024);
  return json(await rollback(env, res, id, data.admin!, {
    revisionId: body?.revision_id,
    confirm: body?.confirm,
    expectedUpdatedAt: typeof body?.expected_updated_at === 'string' ? body.expected_updated_at : null,
    discardDraftChanges: body?.discard_draft_changes,
    confirmations: body?.confirmations && typeof body.confirmations === 'object' ? body.confirmations as Record<string, unknown> : {},
    note: typeof body?.note === 'string' ? body.note : null,
    ipHash: data.ipHash as string,
  }));
};
