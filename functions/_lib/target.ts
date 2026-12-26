import { HttpError } from './http';
import { getResource } from './resources';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function target(params: Record<string, string | string[]>) {
  const res = getResource(String(params.type));
  const id = String(params.id);
  if (!res || !ID.test(id)) throw new HttpError(404, 'not_found', 'Item not found.');
  return { res, id };
}

export function revisionId(params: Record<string, string | string[]>) {
  const rid = String(params.rid);
  if (!ID.test(rid)) throw new HttpError(404, 'not_found', 'Version not found.');
  return rid;
}
