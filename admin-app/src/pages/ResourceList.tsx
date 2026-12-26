import { useEffect, useState } from 'react';
import { api, type ListResponse, type ResourceSpec } from '../api';
import { ErrorBox, formatDate, Loading, Pagination, StatusBadge, useDebounced } from '../components/ui';
import { label, RESOURCE_LABELS, SECTION_NAMES } from '../labels';
import { linkProps, navigate } from '../router';

type Row = Record<string, unknown>;

const STATUS_FILTERS = [
  { v: '', t: 'All statuses' },
  { v: 'draft', t: 'Draft' },
  { v: 'published', t: 'Published' },
  { v: 'unpublished', t: 'Unpublished' },
  { v: 'pending', t: 'Published, with unpublished changes' },
];

function cell(v: unknown, type?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'bool') return v ? 'Yes' : 'No';
  return String(v);
}

export function ResourceList({ spec, query }: { spec: ResourceSpec; query: URLSearchParams }) {
  const names = RESOURCE_LABELS[spec.type];
  const [q, setQ] = useState(query.get('q') ?? '');
  const status = query.get('status') ?? '';
  const sort = query.get('sort') ?? '';
  const dir = query.get('dir') === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(query.get('page') ?? '1') || 1);
  const debouncedQ = useDebounced(q);
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setParams = (patch: Record<string, string>) => {
    const p = new URLSearchParams(query);
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    if (!('page' in patch)) p.delete('page');
    const s = p.toString();
    navigate(`/content/${spec.type}${s ? `?${s}` : ''}`, { replace: true });
  };

  useEffect(() => {
    if ((query.get('q') ?? '') !== debouncedQ) setParams({ q: debouncedQ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const load = () => {
    setError(null);
    const p = new URLSearchParams({ limit: '25', page: String(page) });
    if (query.get('q')) p.set('q', query.get('q')!);
    if (status) p.set('status', status);
    if (sort) { p.set('sort', sort); p.set('dir', dir); }
    api<ListResponse>(`/content/${spec.type}?${p}`).then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, [spec.type, query.toString()]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns = [spec.labelColumn, ...spec.listColumns.filter((c) => c !== spec.labelColumn)];
  const sortBy = (c: string) => setParams({ sort: c, dir: sort === c && dir === 'asc' ? 'desc' : 'asc' });
  const arrow = (c: string) => (sort === c ? (dir === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{names?.title ?? spec.type}</h1>
          {names?.hint ? <p className="muted">{names.hint}</p> : null}
        </div>
        {spec.canCreate ? <a className="btn btn-primary" {...linkProps(`/content/${spec.type}/new`)}>+ New {names?.singular.toLowerCase()}</a> : null}
      </div>

      <div className="filters">
        <input type="search" placeholder={`Search ${names?.title.toLowerCase() ?? ''}`} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Filter by status" value={status} onChange={(e) => setParams({ status: e.target.value })}>
          {STATUS_FILTERS.map((s) => <option key={s.v} value={s.v}>{s.t}</option>)}
        </select>
      </div>

      {error ? <ErrorBox error={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? (
        <div className="empty">{query.get('q') || status ? 'Nothing matches these filters.' : `No ${names?.title.toLowerCase()} yet.`}</div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c} aria-sort={sort === c ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                      <button type="button" className="th-sort" onClick={() => sortBy(c)}>{label(c)}{arrow(c)}</button>
                    </th>
                  ))}
                  <th><button type="button" className="th-sort" onClick={() => sortBy('status')}>Status{arrow('status')}</button></th>
                  <th><button type="button" className="th-sort" onClick={() => sortBy('updated_at')}>Last edited{arrow('updated_at')}</button></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r: Row) => (
                  <tr key={r.id as string} className="row-link" onClick={() => navigate(`/content/${spec.type}/${r.id}`)}>
                    {columns.map((c, i) => (
                      <td key={c} data-label={label(c)}>
                        {i === 0 ? <a {...linkProps(`/content/${spec.type}/${r.id}`)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigate(`/content/${spec.type}/${r.id}`); }}>
                          {spec.type === 'sections' ? SECTION_NAMES[r.id as string] ?? cell(r[c], spec.fields[c]?.type) : cell(r[c], spec.fields[c]?.type)}
                        </a> : cell(r[c], spec.fields[c]?.type)}
                      </td>
                    ))}
                    <td data-label="Status"><StatusBadge status={r.status as string} pending={r.has_pending_changes as number} /></td>
                    <td data-label="Last edited">{formatDate(r.updated_at as string)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} limit={data.limit} total={data.total} onPage={(p) => setParams({ page: String(p) })} />
        </>
      )}
    </div>
  );
}
