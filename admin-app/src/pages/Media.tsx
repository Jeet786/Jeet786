import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type ListResponse, type MediaItem } from '../api';
import { ErrorBox, formatBytes, formatDate, Loading, Pagination, useApp, useConfirm, useDebounced } from '../components/ui';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/gif,application/pdf';
const MAX = 5 * 1024 * 1024;

interface Usage { where: string; id: string; live: boolean; historical?: boolean }

export function MediaLibrary() {
  const { toast } = useApp();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState('created_at:desc');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse<MediaItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = () => {
    setError(null);
    const [s, d] = sort.split(':');
    const p = new URLSearchParams({ page: String(page), limit: '24', sort: s, dir: d });
    if (dq) p.set('q', dq);
    if (kind) p.set('kind', kind);
    api<ListResponse<MediaItem>>(`/media?${p}`).then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, [dq, kind, sort, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setPage(1), [dq, kind, sort]);

  return (
    <div>
      <div className="page-head"><div><h1>Media library</h1><p className="muted">JPG, PNG, WebP, AVIF, GIF or PDF, up to 5 MB. Files are checked on the server.</p></div></div>
      <UploadForm onUploaded={(m) => { toast('ok', `Uploaded ${m.original_filename}.`); setSelected(m.id); load(); }} />
      <div className="filters">
        <input type="search" placeholder="Search file name, alt text or description" aria-label="Search media" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Filter by type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All files</option><option value="image">Images</option><option value="document">Documents</option>
        </select>
        <select aria-label="Sort media" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="created_at:desc">Newest first</option><option value="created_at:asc">Oldest first</option>
          <option value="original_filename:asc">Name A–Z</option><option value="size_bytes:desc">Largest first</option>
        </select>
      </div>
      <div className="media-layout">
        <div>
          {error ? <ErrorBox error={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? <div className="empty">No files found.</div> : (
            <>
              <div className="media-grid">
                {data.items.map((m) => (
                  <button key={m.id} type="button" className={`media-tile${selected === m.id ? ' is-selected' : ''}`} onClick={() => setSelected(m.id)} data-testid="media-tile">
                    {m.kind === 'image' ? <img src={m.url} alt={m.alt_text} loading="lazy" /> : <span className="doc-icon">PDF</span>}
                    <span className="media-name">{m.original_filename}</span>
                    {!m.alt_text && m.kind === 'image' ? <span className="badge badge-pending">No alt text</span> : null}
                  </button>
                ))}
              </div>
              <Pagination page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
            </>
          )}
        </div>
        {selected ? <MediaDetail id={selected} onClose={() => setSelected(null)} onChanged={load} /> : null}
      </div>
    </div>
  );
}

function UploadForm({ onUploaded }: { onUploaded: (m: MediaItem) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const file = fileRef.current?.files?.[0];
    if (!file) { setErr('Choose a file first.'); return; }
    if (file.size > MAX) { setErr('This file is larger than 5 MB.'); return; }
    const form = new FormData();
    form.set('file', file);
    form.set('alt_text', alt);
    form.set('description', desc);
    setBusy(true);
    try {
      const r = await api<{ item: MediaItem }>('/media', { method: 'POST', form });
      setAlt(''); setDesc('');
      if (fileRef.current) fileRef.current.value = '';
      onUploaded(r.item);
    } catch (e2) {
      const ae = e2 as ApiError;
      setErr(Object.values(ae.fields ?? {})[0] ?? ae.message);
    } finally { setBusy(false); }
  };
  return (
    <form className="panel upload" onSubmit={submit}>
      <h2 className="panel-title">Upload</h2>
      <div className="form-grid">
        <label className="field"><span className="field-label">File</span><input ref={fileRef} type="file" accept={ACCEPT} data-testid="upload-file" /></label>
        <label className="field"><span className="field-label">Alt text</span><input value={alt} maxLength={300} onChange={(e) => setAlt(e.target.value)} placeholder="Describe the image for screen readers" data-testid="upload-alt" /></label>
        <label className="field span-2"><span className="field-label">Description (optional)</span><input value={desc} maxLength={1000} onChange={(e) => setDesc(e.target.value)} /></label>
      </div>
      {err ? <div className="field-error" role="alert" data-testid="upload-error">{err}</div> : null}
      <button className="btn btn-primary" disabled={busy} data-testid="upload-submit">{busy ? 'Uploading…' : 'Upload'}</button>
    </form>
  );
}

function MediaDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { toast } = useApp();
  const { confirm, view } = useConfirm();
  const [item, setItem] = useState<(MediaItem & { sha256?: string }) | null>(null);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [alt, setAlt] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const replaceRef = useRef<HTMLInputElement>(null);

  const load = () => api<{ item: MediaItem; usage: Usage[] }>(`/media/${id}`).then((r) => {
    setItem(r.item); setUsage(r.usage); setAlt(r.item.alt_text ?? ''); setDesc(r.item.description ?? '');
  }).catch((e) => toast('error', e.message));
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return <aside className="panel media-detail"><Loading /></aside>;

  const saveMeta = async () => {
    setBusy(true);
    try {
      const r = await api<{ item: MediaItem }>(`/media/${id}`, { method: 'PATCH', body: { alt_text: alt, description: desc, expected_updated_at: item.updated_at } });
      setItem(r.item); toast('ok', 'Saved.'); onChanged();
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };

  const replace = async (confirmLive = false): Promise<void> => {
    const file = replaceRef.current?.files?.[0];
    if (!file) { toast('error', 'Choose a replacement file.'); return; }
    if (file.size > MAX) { toast('error', 'This file is larger than 5 MB.'); return; }
    const form = new FormData();
    form.set('file', file);
    if (confirmLive) form.set('confirm_live_replace', 'yes');
    setBusy(true);
    try {
      await api(`/media/${id}/file`, { method: 'PUT', form });
      toast('ok', 'File replaced.');
      if (replaceRef.current) replaceRef.current.value = '';
      await load(); onChanged();
    } catch (e) {
      const ae = e as ApiError;
      if (ae.code === 'confirmation_required') {
        setBusy(false);
        const ok = await confirm({
          title: 'Replace an image that is live?',
          message: <p>This file is shown on the live site. Replacing it updates the live site <strong>immediately</strong>, without a publish step.</p>,
          confirmLabel: 'Replace on live site', danger: true,
        });
        if (ok) return replace(true);
        return;
      }
      toast('error', Object.values(ae.fields ?? {})[0] ?? ae.message);
    } finally { setBusy(false); }
  };

  const remove = async () => {
    const ok = await confirm({ title: 'Delete this file?', message: <p>The file will be removed from storage. This cannot be undone.</p>, confirmLabel: 'Delete file', danger: true });
    if (!ok) return;
    try {
      await api(`/media/${id}`, { method: 'DELETE', body: { confirm: true } });
      toast('ok', 'Deleted.'); onChanged(); onClose();
    } catch (e) {
      const ae = e as ApiError;
      if (ae.code === 'in_use') {
        const u = (ae.details?.usage as Usage[]) ?? [];
        toast('error', `Still used by: ${u.map((x) => x.where).join(', ')}. Remove it there first.`);
      } else toast('error', ae.message);
    }
  };

  return (
    <aside className="panel media-detail" aria-label="File details">
      {view}
      <div className="media-detail-head"><h2 className="panel-title">File details</h2><button className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close details">✕</button></div>
      {item.kind === 'image' ? <img className="media-preview" src={item.url} alt={item.alt_text} /> : <a className="btn" href={item.url}>Download PDF</a>}
      <dl className="kv">
        <dt>Name</dt><dd>{item.original_filename}</dd>
        <dt>Type</dt><dd>{item.mime_type}</dd>
        <dt>Size</dt><dd>{formatBytes(item.size_bytes)}{item.width ? ` · ${item.width}×${item.height}` : ''}</dd>
        <dt>Uploaded</dt><dd>{formatDate(item.created_at)}</dd>
        {item.legacy_path && !item.r2_key ? <><dt>Source</dt><dd>Static site file <code>{item.legacy_path}</code></dd></> : null}
      </dl>
      <label className="field"><span className="field-label">Alt text</span><input value={alt} maxLength={300} onChange={(e) => setAlt(e.target.value)} data-testid="detail-alt" /></label>
      <label className="field"><span className="field-label">Description</span><textarea rows={3} value={desc} maxLength={1000} onChange={(e) => setDesc(e.target.value)} /></label>
      <button className="btn btn-primary btn-sm" onClick={saveMeta} disabled={busy} data-testid="detail-save">Save details</button>

      <h3 className="sub-title">Used in</h3>
      {usage.length === 0 ? <p className="muted">Not used anywhere.</p> : (
        <ul className="usage">{usage.map((u, i) => <li key={i}>{u.where} {u.live ? <span className="badge badge-published">live</span> : null}{u.historical ? <span className="badge badge-draft" title="Kept so you can roll back to that version">version history</span> : null}</li>)}</ul>
      )}

      <h3 className="sub-title">Replace file</h3>
      <div className="tag-input">
        <input ref={replaceRef} type="file" accept={ACCEPT} aria-label="Replacement file" />
        <button className="btn btn-sm" onClick={() => replace()} disabled={busy}>Replace</button>
      </div>
      <hr />
      <button className="btn btn-danger-ghost btn-sm" onClick={remove} disabled={busy} data-testid="detail-delete">Delete file</button>
    </aside>
  );
}
