import type { Env, RequestData } from '../../../../../../_lib/env';
import { json } from '../../../../../../_lib/http';
import { getRevision } from '../../../../../../_lib/publish';
import { revisionId, target } from '../../../../../../_lib/target';

/** GET: one version, with what restoring it would change on the live site and in the draft. */
export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ env, params }) => {
  const { res, id } = target(params);
  return json(await getRevision(env, res, id, revisionId(params)));
};
