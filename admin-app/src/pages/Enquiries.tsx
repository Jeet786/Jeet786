import { useEffect, useState } from 'react';
import { api, type Enquiry, type ListResponse } from '../api';
import { ErrorBox, formatDate, Loading, Pagination, useApp, useConfirm, useDebounced } from '../components/ui';
import { linkProps, navigate } from '../router';

const TABS = [
  { v: 'new', t: 'New' }, { v: 'read', t: 'Read' }, { v: 'archived', t: 'Archived' }, { v: '', t: 'All' }, { v: 'spam', t: 'Spam' },
];

export function Enquiries({ query }: { query: URLSearchParams }) {
  const status = query.get('status') ?? 'new';
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse<Enquiry> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    setError(null);
    const p = new URLSearchParams({ page: String(page), limit: '25' });
    if (status) p.set('status', status);
    if (dq) p.set('q', dq);
    api<ListResponse<Enquiry>>(`/enquiries?${p}`).then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, [status, dq, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setPage(1), [status, dq]);

  return (
    <div>
      <div className="page-head"><div><h1>Enquiries</h1><p className="muted">Messages from the contact form. Private: never shown on the public site.</p></div></div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.v || 'all'} role="tab" aria-selected={status === t.v} className={`tab${status === t.v ? ' is-active' : ''}`}
            onClick={() => navigate(`/enquiries${t.v === 'new' ? '' : `?status=${t.v || ''}`}`, { replace: true })}>{t.t}</button>
        ))}
      </div>
      <div className="filters"><input type="search" placeholder="Search name, email, subject or message" aria-label="Search enquiries" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {error ? <ErrorBox error={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? <div className="empty">No enquiries here.</div> : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>From</th><th>Subject</th><th>Message</th><th>Received</th></tr></thead>
              <tbody>
                {data.items.map((e) => (
                  <tr key={e.id} className={`row-link${e.status === 'new' ? ' is-unread' : ''}`} onClick={() => navigate(`/enquiries/${e.id}`)}>
                    <td data-label="From"><a {...linkProps(`/enquiries/${e.id}`)} onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); navigate(`/enquiries/${e.id}`); }}>{e.name}</a><div className="muted small">{e.email}</div></td>
                    <td data-label="Subject">{e.subject ?? '—'}</td>
                    <td data-label="Message" className="clip">{e.preview}</td>
                    <td data-label="Received">{formatDate(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

export function EnquiryDetail({ id }: { id: string }) {
  const { toast, refreshCounts } = useApp();
  const { confirm, view } = useConfirm();
  const [item, setItem] = useState<Enquiry | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const r = await api<{ item: Enquiry }>(`/enquiries/${encodeURIComponent(id)}`);
      if (r.item.status === 'new' && !r.item.is_spam) {
        await api(`/enquiries/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: 'read' } });
        r.item.status = 'read';
        refreshCounts();
      }
      setItem(r.item);
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (body: Record<string, unknown>, msg: string) => {
    try {
      await api(`/enquiries/${encodeURIComponent(id)}`, { method: 'PATCH', body });
      toast('ok', msg); refreshCounts(); await load();
    } catch (e) { toast('error', (e as Error).message); }
  };
  const remove = async () => {
    const ok = await confirm({ title: 'Delete this enquiry permanently?', message: <p>This cannot be undone.</p>, confirmLabel: 'Delete permanently', danger: true, phrase: 'DELETE' });
    if (!ok) return;
    try {
      await api(`/enquiries/${encodeURIComponent(id)}`, { method: 'DELETE', body: { confirm: 'DELETE' } });
      toast('ok', 'Enquiry deleted.'); refreshCounts(); navigate('/enquiries');
    } catch (e) { toast('error', (e as Error).message); }
  };

  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!item) return <Loading />;
  return (
    <div>
      {view}
      <div className="page-head">
        <div>
          <a className="back" {...linkProps('/enquiries')}>← Enquiries</a>
          <h1>{item.subject ?? 'Enquiry'}</h1>
          <div className="meta">
            <span className={`badge badge-${item.status === 'archived' ? 'unpublished' : 'draft'}`} data-testid="enquiry-status">{item.status}</span>
            {item.is_spam ? <span className="badge badge-pending">Spam</span> : null}
            <span className="muted">{formatDate(item.created_at)}</span>
          </div>
        </div>
      </div>
      <section className="panel">
        <dl className="kv">
          <dt>From</dt><dd>{item.name}</dd>
          <dt>Email</dt><dd><a href={`mailto:${encodeURIComponent(item.email).replace(/%40/g, '@')}`}>{item.email}</a></dd>
          {item.source_path ? <><dt>Sent from</dt><dd><code>{item.source_path}</code></dd></> : null}
        </dl>
        <div className="message" data-testid="enquiry-message">{item.message}</div>
      </section>
      <div className="savebar">
        <div className="savebar-actions">
          {item.status !== 'new' ? <button className="btn" onClick={() => patch({ status: 'new' }, 'Marked as unread.')}>Mark unread</button> : null}
          {item.status !== 'archived' ? <button className="btn" onClick={() => patch({ status: 'archived' }, 'Archived.')} data-testid="archive">Archive</button>
            : <button className="btn" onClick={() => patch({ status: 'read' }, 'Moved back to inbox.')}>Unarchive</button>}
          <button className="btn" onClick={() => patch({ is_spam: !item.is_spam }, item.is_spam ? 'Marked as not spam.' : 'Marked as spam.')}>{item.is_spam ? 'Not spam' : 'Mark as spam'}</button>
          <button className="btn btn-danger-ghost" onClick={remove} data-testid="delete-enquiry">Delete</button>
        </div>
      </div>
    </div>
  );
}
