import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { linkProps } from '../router';
import { label as fieldLabel } from '../labels';
import { formatDate, Loading } from './ui';

// Shapes returned by the publishing API (functions/_lib/publish.ts).
export interface LineOp { op: ' ' | '+' | '-' | '…'; text: string }
export interface Change { path: string; before: unknown; after: unknown; truncated?: boolean; lines?: LineOp[] | null }
export interface Blocker { code: string; message: string; fields?: Record<string, string>; items?: { type: string; id: string; label: string }[] }
export interface Requirement { type: 'price_change' | 'home_noindex'; message: string; phrase?: string; changes?: Change[] }
export interface Preview {
  item: { id: string; type: string; label: string; status: string; updated_at: string };
  live: { revision_id: string; revision_number: number; published_at: string; published_by: string } | null;
  previously_published: { revision_id: string; revision_number: number } | null;
  has_changes: boolean;
  changes: Change[];
  requirements: Requirement[];
  blockers: Blocker[];
  can_publish: boolean;
}

/** "highlights[proj-x-h1].body_html" → "Highlights › proj-x-h1 › Body (HTML)" */
function prettyPath(path: string) {
  return path.split(/\.|\[|\]\.?/).filter(Boolean).map((p) => fieldLabel(p)).join(' › ');
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(show).join(', ');
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== '').map(([k, x]) => `${fieldLabel(k)}: ${show(x)}`).join(' · ');
  return String(v);
}

export function ChangeList({ changes, empty = 'No differences.', testid }: { changes: Change[]; empty?: string; testid?: string }) {
  if (!changes.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="changes" data-testid={testid}>
      {changes.slice(0, 200).map((c) => (
        <li key={c.path} className="change">
          <div className="change-path">{prettyPath(c.path)}</div>
          {c.lines ? (
            <pre className="line-diff">{c.lines.map((l, i) => (
              <span key={i} className={`ld ld-${l.op === '+' ? 'add' : l.op === '-' ? 'del' : l.op === '…' ? 'gap' : 'ctx'}`}>
                {l.op === '…' ? '⋯' : `${l.op} ${l.text}`}{'\n'}
              </span>
            ))}</pre>
          ) : (
            <div className="change-values">
              <div className="before"><span className="tag">Before</span><span>{show(c.before)}</span></div>
              <div className="after"><span className="tag">After</span><span>{show(c.after)}</span></div>
            </div>
          )}
        </li>
      ))}
      {changes.length > 200 ? <li className="muted">…and {changes.length - 200} more.</li> : null}
    </ul>
  );
}

function Blockers({ blockers }: { blockers: Blocker[] }) {
  if (!blockers.length) return null;
  return (
    <div className="banner banner-error" role="alert" data-testid="publish-blockers">
      {blockers.map((b) => (
        <div key={b.code}>
          <strong>{b.message}</strong>
          {b.items?.length ? <ul>{b.items.map((i) => <li key={i.id}><a {...linkProps(`/content/${i.type}/${i.id}`)}>{i.label}</a></li>)}</ul> : null}
          {b.fields ? <ul>{Object.entries(b.fields).slice(0, 8).map(([k, v]) => <li key={k}><code>{k}</code>: {v}</li>)}</ul> : null}
        </div>
      ))}
    </div>
  );
}

export interface Confirmations { price_change?: boolean; home_noindex?: string }

/** Price and homepage-noindex confirmations, shared by publish and rollback. */
function RequirementInputs({ reqs, value, onChange }: { reqs: Requirement[]; value: Confirmations; onChange: (v: Confirmations) => void }) {
  return (
    <>
      {reqs.map((r) => r.type === 'price_change' ? (
        <div key="price" className="banner banner-warn" data-testid="price-confirm">
          <strong>{r.message}</strong>
          {r.changes ? <ChangeList changes={r.changes} /> : null}
          <label className="check">
            <input type="checkbox" checked={!!value.price_change} onChange={(e) => onChange({ ...value, price_change: e.target.checked })} data-testid="confirm-prices" />
            I confirm these prices should go live.
          </label>
        </div>
      ) : (
        <div key="noindex" className="banner banner-error">
          <strong>{r.message}</strong>
          <label className="field">
            <span className="field-label">Type <code>{r.phrase}</code> to confirm</span>
            <input value={value.home_noindex ?? ''} onChange={(e) => onChange({ ...value, home_noindex: e.target.value })} data-testid="confirm-noindex" />
          </label>
        </div>
      ))}
    </>
  );
}

function requirementsMet(reqs: Requirement[], c: Confirmations) {
  return reqs.every((r) => r.type === 'price_change' ? c.price_change === true : c.home_noindex === r.phrase);
}

/**
 * Review-then-publish dialog. Publishes exactly the saved draft that was
 * reviewed (expected_updated_at), and only this one item.
 */
export function PublishDialog({ type, id, onClose, onPublished }: { type: string; id: string; onClose: () => void; onPublished: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [conf, setConf] = useState<Confirmations>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null); setPreview(null); setReviewed(false); setConf({});
    try { setPreview(await api<Preview>(`/content/${type}/${encodeURIComponent(id)}/publish`)); } catch (e) { setError((e as Error).message); }
  }, [type, id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const go = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      await api(`/content/${type}/${encodeURIComponent(id)}/publish`, {
        method: 'POST', body: { confirm: true, expected_updated_at: preview.item.updated_at, confirmations: conf, note: note || undefined },
      });
      onPublished();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'edit_conflict') { setError('This item changed since you opened the review. The changes below have been reloaded.'); await load(); }
      else setError((e as Error).message);
    } finally { setBusy(false); }
  };

  const ready = !!preview && preview.can_publish && reviewed && requirementsMet(preview.requirements, conf) && !busy;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="publish-title" data-testid="publish-dialog">
        <h2 id="publish-title">Publish to the live site</h2>
        {!preview && !error ? <Loading text="Comparing with the live site…" /> : null}
        {error ? <div className="banner banner-error" role="alert" data-testid="publish-error">{error}</div> : null}
        {preview ? (
          <div className="modal-body">
            <p>
              <strong>{preview.item.label}</strong> ·{' '}
              {preview.live
                ? <>live version {preview.live.revision_number}, published {formatDate(preview.live.published_at)} by {preview.live.published_by}</>
                : preview.previously_published ? <>currently unpublished (last live: version {preview.previously_published.revision_number})</> : <>never published</>}
            </p>
            <p className="muted">Only this item is published. Other drafts stay private.</p>
            <Blockers blockers={preview.blockers} />
            <RequirementInputs reqs={preview.requirements} value={conf} onChange={setConf} />
            <h3 className="sub">{preview.live ? `What changes on the live site (${preview.changes.length})` : `What goes live (${preview.changes.length} fields)`}</h3>
            <div className="changes-scroll"><ChangeList changes={preview.changes} testid="publish-changes" /></div>
            <label className="field">
              <span className="field-label">Note for the version history (optional)</span>
              <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} data-testid="publish-note" />
            </label>
            {preview.can_publish ? (
              <label className="check">
                <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} data-testid="confirm-reviewed" />
                I have reviewed these changes and want them on the public website.
              </label>
            ) : null}
          </div>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-publish" onClick={go} disabled={!ready} data-testid="publish-confirm">
            {busy ? 'Publishing…' : 'Publish now'}
          </button>
        </div>
      </div>
    </div>
  );
}

export { RequirementInputs, requirementsMet };
