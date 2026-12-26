// Publishes every migrated item through the protected admin API, in dependency
// order (case studies before the projects that link to them). Test-only helper:
// it runs against the local throwaway database, never production.
import { call } from './harness.mjs';

const C = '/api/admin/content';
export const ORDER = ['profile', 'sections', 'skills', 'experience', 'case-studies', 'projects', 'consultation'];

export async function listAll(type) {
  const r = await call(`${C}/${type}?limit=100`);
  if (r.status !== 200) throw new Error(`list ${type}: ${r.status} ${r.text.slice(0, 200)}`);
  return r.json.items;
}

export async function publishOne(type, id, extra = {}) {
  const cur = (await call(`${C}/${type}/${id}`)).json.item;
  return call(`${C}/${type}/${id}/publish`, {
    method: 'POST',
    body: { confirm: true, expected_updated_at: cur.updated_at, confirmations: { price_change: true }, ...extra },
  });
}

export async function publishAll({ skip = () => false } = {}) {
  const done = [];
  for (const type of ORDER) {
    for (const item of await listAll(type)) {
      if (skip(type, item.id)) continue;
      const r = await publishOne(type, item.id);
      if (r.status !== 200) throw new Error(`publish ${type}/${item.id}: ${r.status} ${r.text.slice(0, 300)}`);
      done.push(`${type}/${item.id}`);
    }
  }
  return done;
}

export async function setRenderMode(mode, opts = {}) {
  return call('/api/admin/site', { method: 'POST', body: { render_mode: mode, confirm: true }, ...opts });
}
