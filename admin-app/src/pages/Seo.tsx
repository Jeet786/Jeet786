import { useEffect, useState } from 'react';
import { api, type Doc, type ListResponse } from '../api';
import { ErrorBox, Loading, StatusBadge } from '../components/ui';
import { linkProps } from '../router';

interface Row { name: string; to: string; status?: string; title: string; desc: string; index: boolean; canonical: string | null }

/** Overview of SEO settings for every page. Editing happens in each page's editor. */
export function SeoSettings() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const out: Row[] = [];
      const toRow = (name: string, to: string, d: Doc, fallback: string): Row => {
        const seo = (d.seo as Record<string, unknown> | null) ?? {};
        return {
          name, to, status: d.status, title: String(seo.seo_title ?? '') || fallback, desc: String(seo.meta_description ?? ''),
          index: seo.robots_index !== 0, canonical: (seo.canonical_url as string) ?? null,
        };
      };
      try {
        const p = await api<{ item: Doc }>('/content/profile/profile');
        out.push(toRow('Homepage', '/content/profile/profile#seo', p.item, String(p.item.full_name ?? '')));
      } catch { /* profile not seeded yet */ }
      const list = await api<ListResponse>('/content/case-studies?limit=100&sort=sort_order');
      const docs = await Promise.all(list.items.map((c) => api<{ item: Doc }>(`/content/case-studies/${c.id}`)));
      for (const d of docs) out.push(toRow(String(d.item.title), `/content/case-studies/${d.item.id}#seo`, d.item, String(d.item.title)));
      setRows(out);
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { load(); }, []);

  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!rows) return <Loading />;
  const issues = (r: Row) => [
    r.title.length < 20 || r.title.length > 65 ? 'title length' : null,
    r.desc.length < 70 || r.desc.length > 165 ? 'description length' : null,
    !r.index ? 'noindex' : null,
  ].filter(Boolean) as string[];

  return (
    <div>
      <div className="page-head"><div><h1>SEO</h1><p className="muted">Search and social settings for every public page. The sitemap and robots.txt are generated from published pages.</p></div></div>
      {rows.length === 0 ? <div className="empty">No pages yet.</div> : (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Page</th><th>Status</th><th>SEO title</th><th>Description</th><th>Indexing</th><th>Checks</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.to}>
                  <td data-label="Page"><a {...linkProps(r.to)}>{r.name}</a></td>
                  <td data-label="Status"><StatusBadge status={r.status} /></td>
                  <td data-label="SEO title" className="clip">{r.title || '—'} <span className="muted small">({r.title.length})</span></td>
                  <td data-label="Description" className="clip">{r.desc || <span className="muted">Missing</span>} <span className="muted small">({r.desc.length})</span></td>
                  <td data-label="Indexing">{r.index ? 'Index' : <span className="badge badge-pending">noindex</span>}</td>
                  <td data-label="Checks">{issues(r).length ? <span className="warn-text">{issues(r).join(', ')}</span> : <span className="ok-text">OK</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
