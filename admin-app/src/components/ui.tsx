import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SchemaResponse, Status } from '../api';

// ---------------------------------------------------------------------------
// App-wide context: schema + toasts
// ---------------------------------------------------------------------------

interface Toast { id: number; kind: 'ok' | 'error' | 'info'; text: string }
interface AppCtx {
  schema: SchemaResponse;
  email: string;
  toast: (kind: Toast['kind'], text: string) => void;
  refreshCounts: () => void;
  unread: number;
}
export const AppContext = createContext<AppCtx | null>(null);
export function useApp(): AppCtx {
  const c = useContext(AppContext);
  if (!c) throw new Error('AppContext missing');
  return c;
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 4000);
  }, []);
  const view = (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>)}
    </div>
  );
  return { toast, view };
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export function StatusBadge({ status, pending }: { status?: Status | string; pending?: boolean | number }) {
  const s = (status ?? 'draft') as Status;
  const text = s === 'published' ? 'Published' : s === 'unpublished' ? 'Unpublished' : 'Draft';
  return (
    <span className="status-wrap">
      <span className={`badge badge-${s}`} data-status={s}>{text}</span>
      {pending ? <span className="badge badge-pending" title="Saved edits that are not live yet">Unpublished changes</span> : null}
    </span>
  );
}

export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  phrase?: string; // require typing this exactly
}

export function useConfirm() {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [typed, setTyped] = useState('');
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => { setTyped(''); setState({ ...o, resolve }); }), []);
  const close = (ok: boolean) => { state?.resolve(ok); setState(null); };
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const view = state ? (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(false); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{state.title}</h2>
        <div className="modal-body">{state.message}</div>
        {state.phrase ? (
          <label className="field">
            <span className="field-label">Type <code>{state.phrase}</code> to confirm</span>
            <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="confirm-phrase" />
          </label>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={() => close(false)}>Cancel</button>
          <button
            type="button"
            className={`btn ${state.danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={!!state.phrase && typed !== state.phrase}
            onClick={() => close(true)}
            data-testid="confirm-ok"
            autoFocus={!state.phrase}
          >{state.confirmLabel}</button>
        </div>
      </div>
    </div>
  ) : null;
  return { confirm, view };
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

export function Pagination({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return <div className="pager"><span>{total} item{total === 1 ? '' : 's'}</span></div>;
  return (
    <div className="pager">
      <button className="btn btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>← Previous</button>
      <span>Page {page} of {pages} · {total} items</span>
      <button className="btn btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next →</button>
    </div>
  );
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <div className="loading" role="status"><span className="spinner" aria-hidden="true" />{text}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <span>{error}</span>
      {onRetry ? <button className="btn btn-sm" onClick={onRetry}>Try again</button> : null}
    </div>
  );
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
