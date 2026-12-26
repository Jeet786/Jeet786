import type { Env, RequestData } from '../../_lib/env';
import { json } from '../../_lib/http';

export const onRequestGet: PagesFunction<Env, string, RequestData> = async ({ data }) => {
  return json({ email: data.admin!.email, role: data.admin!.role });
};
