import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, formatDate, Loading } from '../components/ui';
import { linkProps } from '../router';

interface Counts { total: number; published: number; draft: number; unpublished: number; pending: number }
interface OverviewData {
  content: Record<string, Counts>;
  recent_edits: { actor_email: string; action: string; entity_type: string | null; entity_id: string | null; created_at: string }[];
  recent_enquiries: { id: string; name: string; subject: string | null; status: string; created_at: string }[];
  unread_enquiries: number;
}

const CARDS: { key: string; title: string; to: string }[] = [
  { key: 'projects', title: 'Projects', to: '/content/projects' },
  { key: 'case_studies', title: 'Case studies', to: '/content/case-studies' },
  { key: 'experience', title: 'Experience', to: '/content/experience' },
  { key: 'consultation', title: 'Consultation cards', to: '/content/consultation' },
  { key: 'education', title: 'Education', to: '/content/education' },
  { key: 'certifications', title: 'Certifications', to: '/content/certifications' },
];

const ACTIONS: Record<string, string> = {
  create: 'created', update: 'saved a draft of', delete: 'deleted', upload: 'uploaded', media_update: 'edited', media_replace: 'replaced',
  media_delete: 'deleted', enquiry_update: 'updated', enquiry_delete: 'deleted', publish: 'published', unpublish: 'unpublished', rollback: 'rolled back',
};

export function Overview() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => { setError(null); api<OverviewData>('/overview').then(setData).catch((e) => setError(e.message)); };
  useEffect(load, []);
  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!data) return <Loading />;

  const sum = (k: keyof Counts) => Object.values(data.content).reduce((n, c) => n + (c[k] ?? 0), 0);
  return (
    <div>
      <div className="page-head"><div><h1>Overview</h1><p className="muted">Content status across the portfolio. Visitor numbers are not tracked by this site.</p></div></div>

      <div className="stat-row">
        <div className="stat"><span className="stat-num">{sum('published')}</span><span className="stat-lbl">Published</span></div>
        <div className="stat"><span className="stat-num">{sum('draft')}</span><span className="stat-lbl">Drafts</span></div>
        <div className="stat"><span className="stat-num">{sum('pending')}</span><span className="stat-lbl">Unpublished changes</span></div>
        <a className="stat stat-link" {...linkProps('/enquiries')}><span className="stat-num">{data.unread_enquiries}</span><span className="stat-lbl">New enquiries</span></a>
      </div>

      <div className="card-grid">
        {CARDS.map((c) => {
          const n = data.content[c.key] ?? { total: 0, published: 0, draft: 0, unpublished: 0, pending: 0 };
          return (
            <a key={c.key} className="card" {...linkProps(c.to)} data-testid={`card-${c.key}`}>
              <div className="card-title">{c.title}</div>
              <div className="card-num">{n.total}</div>
              <div className="card-break">
                <span className="badge badge-published">{n.published} published</span>
                <span className="badge badge-draft">{n.draft} draft</span>
                {n.unpublished ? <span className="badge badge-unpublished">{n.unpublished} unpublished</span> : null}
                {n.pending ? <span className="badge badge-pending">{n.pending} with changes</span> : null}
              </div>
            </a>
          );
        })}
      </div>

      <div className="two-col">
        <section className="panel">
          <h2 className="panel-title">Recent edits</h2>
          {data.recent_edits.length === 0 ? <p className="muted">No edits yet.</p> : (
            <ul className="activity">
              {data.recent_edits.map((e, i) => (
                <li key={i}><span>{e.actor_email} {ACTIONS[e.action] ?? e.action} {e.entity_type?.replace('_', ' ') ?? ''}</span><time className="muted">{formatDate(e.created_at)}</time></li>
              ))}
            </ul>
          )}
        </section>
        <section className="panel">
          <h2 className="panel-title">Recent enquiries</h2>
          {data.recent_enquiries.length === 0 ? <p className="muted">No enquiries yet.</p> : (
            <ul className="activity">
              {data.recent_enquiries.map((e) => (
                <li key={e.id}>
                  <a {...linkProps(`/enquiries/${e.id}`)}>{e.name}{e.subject ? ` · ${e.subject}` : ''}</a>
                  <span>{e.status === 'new' ? <span className="badge badge-pending">New</span> : null} <time className="muted">{formatDate(e.created_at)}</time></span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
