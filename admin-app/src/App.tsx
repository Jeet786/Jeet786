import { useCallback, useEffect, useState } from 'react';
import { api, onSessionExpired, type SchemaResponse } from './api';
import { AppContext, ErrorBox, Loading, useToasts } from './components/ui';
import { linkProps, match, navigate, usePath } from './router';
import { Overview } from './pages/Overview';
import { ResourceList } from './pages/ResourceList';
import { ResourceEditor } from './pages/ResourceEditor';
import { MediaLibrary } from './pages/Media';
import { Enquiries, EnquiryDetail } from './pages/Enquiries';
import { SeoSettings } from './pages/Seo';
import { History } from './pages/History';
import { PublicSite } from './pages/PublicSite';

const NAV: { to: string; label: string; group?: string }[] = [
  { to: '/', label: 'Overview' },
  { to: '/content/profile/profile', label: 'Profile', group: 'Content' },
  { to: '/content/sections', label: 'Homepage sections' },
  { to: '/content/skills/skills', label: 'Skills' },
  { to: '/content/experience', label: 'Experience' },
  { to: '/content/projects', label: 'Projects' },
  { to: '/content/case-studies', label: 'Case studies' },
  { to: '/content/consultation', label: 'Consultation' },
  { to: '/content/education', label: 'Education' },
  { to: '/content/certifications', label: 'Certifications' },
  { to: '/site', label: 'Public site', group: 'Site' },
  { to: '/media', label: 'Media library' },
  { to: '/seo', label: 'SEO' },
  { to: '/enquiries', label: 'Enquiries' },
];

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}

export function App() {
  const { path, query } = usePath();
  const { toast, view: toasts } = useToasts();
  const [schema, setSchema] = useState<SchemaResponse | null>(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [unread, setUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => onSessionExpired(() => setExpired(true)), []);
  const boot = () => {
    setError(null);
    Promise.all([api<{ email: string }>('/me'), api<SchemaResponse>('/schema')])
      .then(([me, s]) => { setEmail(me.email); setSchema(s); })
      .catch((e) => setError(e.message));
  };
  useEffect(boot, []);
  const refreshCounts = useCallback(() => {
    api<{ unread_enquiries: number }>('/overview').then((o) => setUnread(o.unread_enquiries)).catch(() => { /* non-critical */ });
  }, []);
  useEffect(refreshCounts, [refreshCounts]);
  useEffect(() => setMenuOpen(false), [path]);

  if (expired) {
    return (
      <div className="center-screen">
        <div className="panel narrow">
          <h1>Session expired</h1>
          <p className="muted">Your sign-in has ended. Reload to sign in again. Unsaved changes on this page will be lost.</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>Reload and sign in</button>
        </div>
      </div>
    );
  }
  if (error) return <div className="center-screen"><ErrorBox error={error} onRetry={boot} /></div>;
  if (!schema) return <div className="center-screen"><Loading text="Loading admin…" /></div>;

  const specOf = (type: string) => schema.resources.find((r) => r.type === type);
  let page: React.ReactNode = <div className="empty">Page not found. <a {...linkProps('/')}>Go to the overview</a>.</div>;
  let m: Record<string, string> | null;
  if (path === '/') page = <Overview />;
  else if ((m = match('/content/:type', path)) && specOf(m.type)) {
    const spec = specOf(m.type)!;
    page = spec.singletonIds?.length === 1
      ? <Redirect to={`/content/${spec.type}/${spec.singletonIds[0]}`} />
      : <ResourceList key={spec.type} spec={spec} query={query} />;
  } else if ((m = match('/content/:type/:id', path)) && specOf(m.type)) page = <ResourceEditor key={`${m.type}/${m.id}`} spec={specOf(m.type)!} id={m.id} />;
  else if ((m = match('/content/:type/:id/history', path)) && specOf(m.type)) page = <History key={`${m.type}/${m.id}`} spec={specOf(m.type)!} id={m.id} />;
  else if (path === '/site') page = <PublicSite />;
  else if (path === '/media') page = <MediaLibrary />;
  else if (path === '/seo') page = <SeoSettings />;
  else if (path === '/enquiries') page = <Enquiries query={query} />;
  else if ((m = match('/enquiries/:id', path))) page = <EnquiryDetail key={m.id} id={m.id} />;

  const active = (to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`) || (to.split('/').length > 3 && path.startsWith(to.split('/').slice(0, 3).join('/'))));

  return (
    <AppContext.Provider value={{ schema, email, toast, refreshCounts, unread }}>
      <div className={`shell${menuOpen ? ' menu-open' : ''}`}>
        <header className="topbar">
          <button className="menu-btn" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} data-testid="menu-btn">☰</button>
          <span className="brand">Jeet Thakur <span className="brand-sub">admin</span></span>
          <span className="spacer" />
          <a className="topbar-link" href="/" target="_blank" rel="noopener">View site ↗</a>
          <span className="user" title={email}>{email}</span>
          <a className="topbar-link" href="/cdn-cgi/access/logout">Sign out</a>
        </header>
        <nav className="sidebar" aria-label="Admin sections">
          {NAV.map((n) => (
            <div key={n.to}>
              {n.group ? <div className="nav-group">{n.group}</div> : null}
              <a className={`nav-link${active(n.to) ? ' is-active' : ''}`} {...linkProps(n.to)} aria-current={active(n.to) ? 'page' : undefined}>
                {n.label}
                {n.to === '/enquiries' && unread > 0 ? <span className="nav-count" aria-label={`${unread} new`}>{unread}</span> : null}
              </a>
            </div>
          ))}
        </nav>
        <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
        <main className="content">{page}</main>
      </div>
      {toasts}
    </AppContext.Provider>
  );
}
