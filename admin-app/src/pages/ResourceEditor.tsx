import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type Doc, type FieldSpec, type ResourceSpec } from '../api';
import { ChildList, ObjectFields, TechEditor, type Errors } from '../components/fields';
import { SeoEditor } from '../components/seo';
import { ErrorBox, formatDate, Loading, StatusBadge, useApp, useConfirm } from '../components/ui';
import { linkProps, navigate, setNavigationGuard } from '../router';
import { RESOURCE_LABELS, SECTION_NAMES } from '../labels';
import { PublishDialog } from '../components/publish';

type Row = Record<string, unknown>;

function blankDoc(spec: ResourceSpec): Row {
  const doc: Row = {};
  for (const [k, f] of Object.entries(spec.fields) as [string, FieldSpec][]) {
    if (f.type === 'enum' && f.required) doc[k] = f.values?.[0];
    else if (f.type === 'bool') doc[k] = f.default ?? 0;
    else if (f.type === 'int' && f.default !== undefined) doc[k] = f.default;
  }
  for (const c of spec.children) doc[c.key] = [];
  if (spec.technologies) doc.technologies = [];
  return doc;
}

export function titleOf(spec: ResourceSpec, doc: Row | null): string {
  if (!doc) return '';
  if (spec.type === 'sections' || spec.type === 'skills') return SECTION_NAMES[doc.id as string] ?? String(doc.id);
  return String(doc[spec.labelColumn] ?? '') || `Untitled ${RESOURCE_LABELS[spec.type]?.singular.toLowerCase() ?? 'item'}`;
}

let carriedNotice: Record<string, string[]> = {};

/** Content types that appear on the public site, so they can be previewed there. */
const PREVIEW_TYPES = ['profile', 'sections', 'skills', 'experience', 'projects', 'case-studies', 'consultation'];

export function ResourceEditor({ spec, id }: { spec: ResourceSpec; id: string }) {
  const { toast, schema, refreshCounts } = useApp();
  const { confirm, view: confirmView } = useConfirm();
  const isNew = id === 'new';
  const [doc, setDoc] = useState<Row | null>(isNew ? blankDoc(spec) : null);
  const [saved, setSaved] = useState<string>(isNew ? JSON.stringify(blankDoc(spec)) : '');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [publishing, setPublishing] = useState(false);
  // A new item's editor remounts under its new id; carry the sanitiser notice across.
  const [sanitized, setSanitized] = useState<Record<string, string[]>>(() => { const n = carriedNotice; carriedNotice = {}; return n; });
  const names = RESOURCE_LABELS[spec.type];

  const load = useCallback(async () => {
    if (isNew) return;
    setLoadError(null);
    try {
      const r = await api<{ item: Doc }>(`/content/${spec.type}/${encodeURIComponent(id)}`);
      setDoc(r.item);
      setSaved(JSON.stringify(r.item));
      setConflict(false);
      setErrors({});
    } catch (e) {
      setLoadError(e instanceof ApiError && e.status === 404 ? 'This item does not exist or was deleted.' : (e as Error).message);
    }
  }, [spec.type, id, isNew]);

  useEffect(() => { load(); }, [load]);
  const loaded = doc !== null;
  useEffect(() => {
    if (loaded && location.hash === '#seo') document.getElementById('seo')?.scrollIntoView();
  }, [loaded]);

  const dirty = doc !== null && JSON.stringify(doc) !== saved;
  useEffect(() => {
    setNavigationGuard(dirty ? () => window.confirm('You have unsaved changes. Leave without saving?') : null);
    const before = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); } };
    window.addEventListener('beforeunload', before);
    return () => { setNavigationGuard(null); window.removeEventListener('beforeunload', before); };
  }, [dirty]);

  const save = async (confirmations: Row = {}) => {
    if (!doc) return;
    setSaving(true);
    setErrors({});
    try {
      let item: Doc;
      let removed: Record<string, string[]>;
      if (isNew) {
        const r = await api<{ item: Doc; sanitized: Record<string, string[]> }>(`/content/${spec.type}`, { method: 'POST', body: { data: doc } });
        item = r.item; removed = r.sanitized;
      } else {
        const r = await api<{ item: Doc; sanitized: Record<string, string[]> }>(`/content/${spec.type}/${encodeURIComponent(id)}`, {
          method: 'PUT', body: { data: doc, expected_updated_at: doc.updated_at, confirmations },
        });
        item = r.item; removed = r.sanitized;
      }
      setDoc(item);
      setSaved(JSON.stringify(item));
      setSanitized(removed ?? {});
      toast('ok', 'Draft saved. The live site is unchanged.');
      refreshCounts();
      if (isNew) { carriedNotice = removed ?? {}; setNavigationGuard(null); navigate(`/content/${spec.type}/${item.id}`, { replace: true }); }
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === 'confirmation_required' && e.details?.confirmation === 'home_noindex') {
        const phrase = String(e.details.phrase ?? schema.confirmations.home_noindex);
        const ok = await confirm({
          title: 'Hide the homepage from search engines?',
          message: <p>This tells search engines to drop <strong>jeetthakur.co.in</strong> from their results. It takes effect only when you publish, but it is rarely what you want.</p>,
          confirmLabel: 'Save with noindex', danger: true, phrase,
        });
        setSaving(false);
        if (ok) return save({ ...confirmations, home_noindex: phrase });
        return;
      }
      if (e.code === 'edit_conflict') setConflict(true);
      if (e.code === 'slug_taken') setErrors({ slug: 'Another item already uses this URL slug.' });
      else setErrors(e.fields);
      toast('error', e.code === 'validation_failed' ? 'Please fix the highlighted fields.' : e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Delete this ${names?.singular.toLowerCase() ?? 'item'}?`,
      message: <p>It will be removed from the admin. Its revision history is kept.</p>,
      confirmLabel: 'Delete', danger: true,
    });
    if (!ok) return;
    try {
      await api(`/content/${spec.type}/${encodeURIComponent(id)}`, { method: 'DELETE', body: { confirm: true } });
      setNavigationGuard(null);
      toast('ok', 'Deleted.');
      refreshCounts();
      navigate(`/content/${spec.type}`);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };

  const unpublish = async () => {
    const ok = await confirm({
      title: `Take this ${names?.singular.toLowerCase() ?? 'item'} off the live site?`,
      message: <p>It disappears from the public website and its listings. Your draft and every published version are kept, so you can publish it again or roll back later.</p>,
      confirmLabel: 'Unpublish', danger: true,
    });
    if (!ok || !doc) return;
    try {
      await api(`/content/${spec.type}/${encodeURIComponent(id)}/unpublish`, { method: 'POST', body: { confirm: true, expected_updated_at: doc.updated_at } });
      toast('ok', 'Unpublished. It is no longer on the live site.');
      refreshCounts();
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'edit_conflict') setConflict(true);
      toast('error', (e as Error).message);
    }
  };

  const errorCount = useMemo(() => Object.keys(errors).length, [errors]);

  if (loadError) return <ErrorBox error={loadError} onRetry={load} />;
  if (!doc) return <Loading />;

  const pending = doc.status === 'published' && (!doc.published_at || String(doc.updated_at) > String(doc.published_at));
  const listPath = spec.singletonIds?.length === 1 ? '/' : `/content/${spec.type}`;

  const previewUrl = !isNew && PREVIEW_TYPES.includes(spec.type)
    ? `/admin/preview/${spec.type === 'case-studies' && doc.slug ? encodeURIComponent(String(doc.slug)) : ''}?item=${encodeURIComponent(`${spec.type}:${id}`)}`
    : null;

  return (
    <div className="editor">
      {confirmView}
      {publishing ? (
        <PublishDialog type={spec.type} id={id} onClose={() => setPublishing(false)}
          onPublished={async () => { setPublishing(false); toast('ok', 'Published. The live site now shows this version.'); refreshCounts(); await load(); }} />
      ) : null}
      <div className="page-head">
        <div>
          {spec.singletonIds?.length !== 1 ? <a className="back" {...linkProps(listPath)}>← {names?.title}</a> : null}
          <h1>{isNew ? `New ${names?.singular.toLowerCase()}` : titleOf(spec, doc)}</h1>
          <div className="meta">
            {isNew ? <StatusBadge status="draft" /> : <StatusBadge status={doc.status as string} pending={pending} />}
            {!isNew ? <span className="muted">Last saved {formatDate(doc.updated_at as string)}</span> : null}
            {doc.published_at && doc.status === 'published' ? <span className="muted">· Published {formatDate(doc.published_at as string)}</span> : null}
            {!isNew ? <a className="muted" {...linkProps(`/content/${spec.type}/${id}/history`)} data-testid="history-link">· Version history</a> : null}
          </div>
        </div>
      </div>

      {conflict ? (
        <div className="banner banner-warn" role="alert">
          <span>This item was changed in another tab or session after you opened it. Saving now would overwrite those edits.</span>
          <button className="btn btn-sm" onClick={load}>Reload latest version (discards your edits)</button>
        </div>
      ) : null}
      {errorCount > 0 ? (
        <div className="banner banner-error" role="alert" data-testid="error-summary">
          <strong>{errorCount} field{errorCount === 1 ? '' : 's'} need attention.</strong>
          <ul>{Object.entries(errors).slice(0, 8).map(([k, v]) => <li key={k}><code>{k}</code>: {v}</li>)}</ul>
        </div>
      ) : null}
      {Object.keys(sanitized).length ? (
        <div className="banner banner-info" role="status" data-testid="sanitized-notice">
          <strong>Some markup was removed for safety:</strong>
          <ul>{Object.entries(sanitized).map(([k, v]) => <li key={k}><code>{k}</code>: {v.join(', ')}</li>)}</ul>
        </div>
      ) : null}

      <section className="panel">
        <h2 className="panel-title">Content</h2>
        <ObjectFields fields={spec.fields} value={doc} onChange={setDoc} errors={errors} refs={spec.refs} />
      </section>

      {spec.children.map((c) => (
        <section className="panel" key={c.key}>
          <ChildList spec={c} items={(doc[c.key] as Row[]) ?? []} errors={errors} path={c.key} onChange={(v) => setDoc({ ...doc, [c.key]: v })} />
        </section>
      ))}

      {spec.technologies ? (
        <section className="panel">
          <TechEditor value={(doc.technologies as never[]) ?? []} flags={spec.technologies.flags} max={spec.technologies.maxItems} errors={errors}
            onChange={(v) => setDoc({ ...doc, technologies: v })} />
        </section>
      ) : null}

      {spec.seo ? (
        <section className="panel" id="seo">
          <SeoEditor owner={spec.seo} value={(doc.seo as Row) ?? null} onChange={(v) => setDoc({ ...doc, seo: v })} errors={errors}
            fallbackTitle={String(doc.title ?? doc.full_name ?? '')} />
        </section>
      ) : null}

      <div className="savebar">
        <span className="muted" data-testid="savebar-text">
          {dirty ? 'Unsaved changes' : 'All changes saved'} · <strong>Save draft</strong> keeps changes private. <strong>Publish…</strong> lets you review them, then puts this item on the live site.
        </span>
        <div className="savebar-actions">
          {previewUrl ? (
            <a className="btn" href={previewUrl} target="_blank" rel="noopener" data-testid="preview"
              title={dirty ? 'Shows the last saved draft. Save first to include your latest edits.' : 'Shows this draft on the site, privately'}>Preview ↗</a>
          ) : null}
          {!isNew && spec.canDelete ? <button className="btn btn-danger-ghost" onClick={remove} disabled={saving}>Delete</button> : null}
          {!isNew && !spec.singletonIds && doc.status === 'published' ? <button className="btn btn-danger-ghost" onClick={unpublish} disabled={saving || dirty} data-testid="unpublish">Unpublish…</button> : null}
          <button className="btn btn-primary" onClick={() => save()} disabled={saving || (!dirty && !isNew)} data-testid="save">
            {saving ? 'Saving…' : 'Save draft'}
          </button>
          {!isNew ? (
            <button className="btn btn-publish" onClick={() => setPublishing(true)} disabled={saving || dirty} data-testid="publish"
              title={dirty ? 'Save the draft first. Only saved drafts can be published.' : 'Review the changes, then publish'}>
              Publish…
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
