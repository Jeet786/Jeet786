import type { Env, RequestData } from '../../_lib/env';
import { HttpError } from '../../_lib/http';

// Unknown admin API paths. Reached only after authentication (see _middleware).
export const onRequest: PagesFunction<Env, string, RequestData> = async () => {
  throw new HttpError(404, 'not_found', 'Not found.');
};
