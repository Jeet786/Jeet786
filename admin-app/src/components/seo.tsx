import { ObjectFields, type Errors } from './fields';
import { useApp } from './ui';

type Row = Record<string, unknown>;

/** SEO panel: fields come from the server schema; adds length guidance and a search preview. */
export function SeoEditor({ owner, value, onChange, errors, fallbackTitle }: {
  owner: 'home' | 'case_study'; value: Row | null; onChange: (v: Row) => void; errors: Errors; fallbackTitle: string;
}) {
  const { schema } = useApp();
  const v: Row = value ?? { robots_index: 1, robots_follow: 1 };
  const title = String(v.seo_title ?? '') || fallbackTitle;
  const desc = String(v.meta_description ?? '');
  const noindex = v.robots_index === 0 || v.robots_index === false;
  return (
    <div>
      <h2 className="panel-title">SEO and social sharing</h2>
      {noindex ? (
        <div className={`banner ${owner === 'home' ? 'banner-error' : 'banner-warn'}`} role="alert">
          {owner === 'home'
            ? 'Indexing is off for the homepage. Search engines would drop the whole site. Saving asks for a typed confirmation.'
            : 'Indexing is off: this page will not appear in search results and will be left out of the sitemap.'}
        </div>
      ) : null}
      <div className="serp" aria-label="Search result preview">
        <div className="serp-url">jeetthakur.co.in</div>
        <div className="serp-title">{title.slice(0, 70) || 'Page title'}{title.length > 70 ? '…' : ''}</div>
        <div className="serp-desc">{desc.slice(0, 165) || 'Add a meta description to control this text.'}{desc.length > 165 ? '…' : ''}</div>
      </div>
      <ul className="seo-checks">
        <li className={title.length >= 20 && title.length <= 65 ? 'ok' : 'warn'}>Title length {title.length} (aim for 20–65)</li>
        <li className={desc.length >= 70 && desc.length <= 165 ? 'ok' : 'warn'}>Description length {desc.length} (aim for 70–165)</li>
      </ul>
      <ObjectFields fields={schema.seo} value={v} onChange={onChange} errors={errors} prefix="seo" refs={{ og_image_media_id: 'media' }} />
    </div>
  );
}
