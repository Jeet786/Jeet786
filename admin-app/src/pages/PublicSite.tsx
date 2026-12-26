import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { ErrorBox, Loading, formatDate, useApp, useConfirm } from '../components/ui';
import { linkProps } from '../router';

interface Check { type: string; id: string; label: string; exists: boolean; published: boolean }
interface SiteState {
  render_mode: 'static' | 'cms';
  publish_version: number;
  published_at: string | null;
  ready: boolean;
  checks: Check[];
  counts: Record<string, { draft: number; published: number; unpublished: number }>;
}

const TYPE_NAMES: Record<string, string> = { experience: 'Experience', projects: 'Projects', 'case-studies': 'Case studies', consultation: 'Consultation cards' };
const editorPath = (c: Check) => (c.type === 'sections' ? `/content/sections/${c.id}` : `/content/${c.type}/${c.id}`);

/** How the public site is served, readiness for the CMS, and private previews. */
export function PublicSite() {
  const { toast } = useApp();
  const { confirm, view: confirmView } = useConfirm();
  const [state, setState] = useState<SiteState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => { setError(null); api<SiteState>('/site').then(setState).catch((e) => setError(e.message)); };
  useEffect(load, []);

  const switchTo = async (mode: 'static' | 'cms') => {
    const ok = await confirm(mode === 'cms' ? {
      title: 'Serve the public site from the CMS?',
      message: <>
        <p>Every public page will be built from <strong>published</strong> content. Drafts stay private.</p>
        <p>Check the published preview first. You can switch back to the original files at any time; that takes effect immediately.</p>
      </>,
      confirmLabel: 'Serve from the CMS',
    } : {
      title: 'Go back to the original static files?',
      message: <p>The public site will show the original HTML files again, exactly as before the CMS. Published content is kept, and you can switch back later.</p>,
      confirmLabel: 'Use the static files',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      setState(await api<SiteState>('/site', { method: 'POST', body: { render_mode: mode, confirm: true } }));
      toast('ok', mode === 'cms' ? 'The public site is now served from published CMS content.' : 'The public site is back on the original static files.');
    } catch (e) {
      const err = e as ApiError;
      toast('error', err.message);
      load();
    } finally { setBusy(false); }
  };

  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!state) return <Loading />;
  const missing = state.checks.filter((c) => !c.published);
  const cms = state.render_mode === 'cms';

  return (
    <div>
      {confirmView}
      <div className="page-head">
        <div>
          <h1>Public site</h1>
          <p className="muted">Choose how jeetthakur.co.in is served, and preview it privately before visitors see it.</p>
        </div>
      </div>

      <section className="panel" data-testid="mode-panel">
        <h2 className="panel-title">Currently serving</h2>
        <p data-testid="render-mode">
          {cms
            ? <><strong>Published CMS content.</strong> Pages, sitemap and prices come from what you have published.</>
            : <><strong>The original static files.</strong> Publishing updates the database, prices and media, but the pages themselves stay the original HTML until you switch.</>}
        </p>
        <p className="muted small">Site version {state.publish_version}{state.published_at ? ` · last change ${formatDate(state.published_at)}` : ''}</p>
        <div className="row-actions">
          {cms
            ? <button className="btn btn-danger-ghost" onClick={() => switchTo('static')} disabled={busy} data-testid="use-static">Switch back to the static files…</button>
            : <button className="btn btn-publish" onClick={() => switchTo('cms')} disabled={busy || !state.ready} data-testid="use-cms"
                title={state.ready ? 'Serve the public site from published content' : 'Publish the items listed below first'}>Serve from the CMS…</button>}
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Ready to serve from the CMS?</h2>
        {missing.length === 0
          ? <p className="ok-text" data-testid="ready">Yes. Everything the homepage needs is published.</p>
          : (
            <>
              <p className="warn-text" data-testid="not-ready">Publish these first:</p>
              <ul>{missing.map((c) => <li key={`${c.type}/${c.id}`}><a {...linkProps(editorPath(c))}>{c.label}</a>{c.exists ? '' : ' (missing)'}</li>)}</ul>
            </>
          )}
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Content</th><th>Published</th><th>Draft only</th><th>Unpublished</th></tr></thead>
            <tbody>
              {Object.entries(state.counts).map(([type, c]) => (
                <tr key={type}>
                  <td data-label="Content"><a {...linkProps(`/content/${type}`)}>{TYPE_NAMES[type] ?? type}</a></td>
                  <td data-label="Published">{c.published}</td>
                  <td data-label="Draft only">{c.draft}</td>
                  <td data-label="Unpublished">{c.unpublished}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Private preview</h2>
        <p className="muted">Opens in a new tab. Only you can see it; it is never cached or indexed, and its contact form sends nothing.</p>
        <div className="row-actions">
          <a className="btn" href="/admin/preview/?mode=published" target="_blank" rel="noopener" data-testid="preview-published">Published content ↗</a>
          <a className="btn" href="/admin/preview/?mode=drafts" target="_blank" rel="noopener" data-testid="preview-drafts">All current drafts ↗</a>
        </div>
        <p className="muted small">"Published content" is exactly what visitors will see once the site is served from the CMS. Each editor also has a Preview button for one item's draft.</p>
      </section>
    </div>
  );
}
