import type { Env, RequestData } from '../../../../../../_lib/env';
import { json } from '../../../../../../_lib/http';
import { listRevisions } from '../../../../../../_lib/publish';
import { target } from '../../../../../../_lib/target';

/** GET: published versions, draft checkpoints and the publish/unpublish/rollback log. */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env, params }) => {
  const { res, id } = target(params);
  return json(await listRevisions(env, res, id));
};
