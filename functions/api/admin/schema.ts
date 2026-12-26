import type { Env, RequestData } from '../../_lib/env';
import { json } from '../../_lib/http';
import { RESOURCES, SEO_SCHEMA, type ChildDef } from '../../_lib/resources';
import type { Field, Schema } from '../../_lib/validate';
import { HOME_NOINDEX_CONFIRMATION } from '../../_lib/content';

/**
 * Describes every content type so the admin UI can render forms from the
 * server's own rules. Validation still happens only on the server.
 */
function field(f: Field) {
  const out: Record<string, unknown> = { type: f.type };
  for (const k of ['max', 'min', 'required', 'values', 'profile', 'patternMsg', 'default', 'absolute', 'maxItems', 'itemMax', 'kind'] as const) {
    if (k in f) out[k] = (f as Record<string, unknown>)[k];
  }
  if ('pattern' in f && f.pattern) out.pattern = f.pattern.source;
  return out;
}

const schema = (s: Schema) => Object.fromEntries(Object.entries(s).map(([k, f]) => [k, field(f)]));

function child(c: ChildDef): Record<string, unknown> {
  return {
    key: c.key, maxItems: c.maxItems, hasId: c.hasId, uniqueBy: c.uniqueBy ?? null,
    fields: schema(c.schema), refs: c.refs ?? {}, child: c.child ? child(c.child) : null,
  };
}

export const onRequestGet: PagesFunction<Env, string, RequestData> = async () => {
  const resources = Object.values(RESOURCES).map((r) => ({
    type: r.type,
    entityType: r.entityType,
    singletonIds: r.singletonIds ?? null,
    canCreate: !r.singletonIds,
    canDelete: r.softDelete,
    labelColumn: r.labelColumn,
    listColumns: r.listColumns,
    sortable: [...r.listColumns, 'status', 'updated_at', 'published_at'],
    fields: schema(r.schema),
    refs: r.refs ?? {},
    children: r.children.map(child),
    technologies: r.technologies ? { flags: r.technologies.flags, maxItems: r.technologies.maxItems } : null,
    seo: r.seoOwner ?? null,
  }));
  return json({ resources, seo: schema(SEO_SCHEMA), confirmations: { home_noindex: HOME_NOINDEX_CONFIRMATION } });
};
