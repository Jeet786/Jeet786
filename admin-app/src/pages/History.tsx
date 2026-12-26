import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type ResourceSpec } from '../api';
import { linkProps } from '../router';
import { RESOURCE_LABELS } from '../labels';
import { ErrorBox, formatDate, Loading, useApp } from '../components/ui';
import { ChangeList, RequirementInputs, requirementsMet, type Change, type Confirmations, type Requirement } from '../components/publish';

interface RevisionSummary { id: string; revision_number: number; kind: 'draft' | 'publish'; note: string | null; created_by: string; created_at: string; is_live: boolean }
interface HistoryEvent { id: string; action: 'publish' | 'unpublish' | 'rollback'; revision_number: number | null; previous_revision_number: number | null; actor_email: string; note: string | null; created_at: string }
interface HistoryResponse { status: string; live_revision_id: string | null; revisions: RevisionSummary[]; events: HistoryEvent[] }
interface RevisionDetail {
  revision: RevisionSummary;
  changes_vs_live: Change[];
  changes_vs_draft: Change[];
  draft_matches_live: boolean;
  can_roll_back: boolean;
  requirements: Requirement[];
}

const ACTION_TEXT = { publish: 'Published', unpublish: 'Unpublished', rollback: 'Rolled back' } as const;

export function History({ spec, id }: { spec: ResourceSpec; id: string }) {
  const { toast, refreshCounts } = useApp();
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<RevisionDetail | null>(null);
  const [showDrafts, setShowDrafts] = useState(false);
  const [rolling, setRolling] = useState(false);
  const names = RESOURCE_LABELS[spec.type];

  const load = useCallback(async () => {
    setError(null);
    try { setData(await api<HistoryResponse>(`/content/${spec.type}/${encodeURIComponent(id)}/revisions`)); } catch (e) { setError((e as Error).message); }
  }, [spec.type, id]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    setDetail(null);
    api<RevisionDetail>(`/content/${spec.type}/${encodeURIComponent(id)}/revisions/${selected}`).then(setDetail, (e) => toast('error', (e as Error).message));
  }, [selected, spec.type, id, toast]);

  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!data) return <Loading />;
  const revisions = data.revisions.filter((r) => showDrafts || r.kind === 'publish');

  return (
    <div className="history">
      <div className="page-head">
        <div>
          <a className="back" {...linkProps(`/content/${spec.type}/${id}`)}>← Back to the editor</a>
          <h1>Version history</h1>
          <p className="muted">{names?.singular} · {data.status === 'published' ? 'live' : data.status}. Published versions are kept permanently and can be restored.</p>
        </div>
      </div>

      <div className="history-layout">
        <section className="panel">
          <div className="toolbar">
            <h2 className="panel-title">Versions</h2>
            <label className="check"><input type="checkbox" checked={showDrafts} onChange={(e) => setShowDrafts(e.target.checked)} /> Show draft saves</label>
          </div>
          {revisions.length === 0 ? <p className="muted" data-testid="no-versions">Nothing has been published yet.</p> : (
            <ul className="versions" data-testid="versions">
              {revisions.map((r) => (
                <li key={r.id}>
                  <button className={`version${selected === r.id ? ' is-selected' : ''}`} onClick={() => setSelected(r.id)} data-testid={`version-${r.revision_number}`}>
                    <span className="version-num">v{r.revision_number}</span>
                    <span className={`badge badge-${r.kind === 'publish' ? 'published' : 'draft'}`}>{r.kind === 'publish' ? 'Published' : 'Draft save'}</span>
                    {r.is_live ? <span className="badge badge-live" data-testid="live-badge">Live</span> : null}
                    <span className="version-meta">{formatDate(r.created_at)} · {r.created_by}</span>
                    {r.note ? <span className="version-note">{r.note}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <h3 className="sub">Activity</h3>
          {data.events.length === 0 ? <p className="muted">No publishing activity yet.</p> : (
            <ul className="events" data-testid="events">
              {data.events.map((e) => (
                <li key={e.id}>
                  <strong>{ACTION_TEXT[e.action]}</strong>
                  {e.action === 'unpublish' ? '' : ` v${e.revision_number}`}
                  {e.previous_revision_number ? ` (was v${e.previous_revision_number})` : ''} · {formatDate(e.created_at)} · {e.actor_email}
                  {e.note ? <div className="muted">{e.note}</div> : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" data-testid="version-detail">
          {!selected ? <p className="muted">Select a version to see how it differs from the live site and from your draft.</p> : !detail ? <Loading /> : (
            <>
              <h2 className="panel-title">Version {detail.revision.revision_number}{detail.revision.is_live ? ' (live)' : ''}</h2>
              <p className="muted">{detail.revision.kind === 'publish' ? 'Published' : 'Draft saved'} {formatDate(detail.revision.created_at)} by {detail.revision.created_by}</p>
              {detail.can_roll_back ? (
                <button className="btn btn-publish" onClick={() => setRolling(true)} data-testid="rollback">Roll back to this version…</button>
              ) : detail.revision.kind === 'publish' ? <p className="muted">This is what the live site shows now.</p> : <p className="muted">Draft saves are kept for reference. Only published versions can be rolled back to.</p>}
              <h3 className="sub">Compared with the live site</h3>
              <ChangeList changes={detail.changes_vs_live} empty={data.live_revision_id ? 'Identical to the live version.' : 'Nothing is live at the moment.'} testid="changes-vs-live" />
              <h3 className="sub">Compared with your current draft</h3>
              <ChangeList changes={detail.changes_vs_draft} empty="Identical to your current draft." />
            </>
          )}
        </section>
      </div>

      {rolling && detail ? (
        <RollbackDialog
          spec={spec} id={id} detail={detail}
          onClose={() => setRolling(false)}
          onDone={async () => { setRolling(false); toast('ok', `Rolled back. Version ${detail.revision.revision_number} is live again.`); refreshCounts(); setSelected(null); await load(); }}
        />
      ) : null}
    </div>
  );
}

function RollbackDialog({ spec, id, detail, onClose, onDone }: { spec: ResourceSpec; id: string; detail: RevisionDetail; onClose: () => void; onDone: () => void }) {
  const [conf, setConf] = useState<Confirmations>({});
  const [discard, setDiscard] = useState(false);
  const [needsDiscard, setNeedsDiscard] = useState(!detail.draft_matches_live && detail.changes_vs_draft.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true); setError(null);
    try {
      const item = await api<{ item: { updated_at: string } }>(`/content/${spec.type}/${encodeURIComponent(id)}`);
      await api(`/content/${spec.type}/${encodeURIComponent(id)}/rollback`, {
        method: 'POST',
        body: { revision_id: detail.revision.id, confirm: true, expected_updated_at: item.item.updated_at, discard_draft_changes: discard, confirmations: conf },
      });
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'draft_has_changes') { setNeedsDiscard(true); setError(e.message); }
      else setError((e as Error).message);
    } finally { setBusy(false); }
  };
  const ready = !busy && requirementsMet(detail.requirements, conf) && (!needsDiscard || discard);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="rb-title" data-testid="rollback-dialog">
        <h2 id="rb-title">Roll back to version {detail.revision.revision_number}?</h2>
        <div className="modal-body">
          <p>Version {detail.revision.revision_number} becomes live again, complete with all its fields, lists, tags and SEO settings, and your draft is restored to it. This is recorded as a new version, so you can undo it the same way.</p>
          {error ? <div className="banner banner-error" role="alert">{error}</div> : null}
          <RequirementInputs reqs={detail.requirements} value={conf} onChange={setConf} />
          {needsDiscard ? (
            <label className="check banner banner-warn">
              <input type="checkbox" checked={discard} onChange={(e) => setDiscard(e.target.checked)} data-testid="confirm-discard" />
              Replace my unpublished draft changes. (They stay available as a draft save in the history.)
            </label>
          ) : null}
          <h3 className="sub">What changes on the live site</h3>
          <div className="changes-scroll"><ChangeList changes={detail.changes_vs_live} empty="Nothing is live at the moment; this version will become live." /></div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-publish" onClick={go} disabled={!ready} data-testid="rollback-confirm">{busy ? 'Rolling back…' : 'Roll back and publish'}</button>
        </div>
      </div>
    </div>
  );
}
