import { useEffect, useState } from 'react';
import { api, type ChildSpec, type FieldSpec, type ListResponse, type MediaItem } from '../api';
import { FIELD_HINTS, label, singular } from '../labels';

type Row = Record<string, unknown>;
export type Errors = Record<string, string>;

// ---------------------------------------------------------------------------
// One field
// ---------------------------------------------------------------------------

interface FieldProps {
  name: string;
  spec: FieldSpec;
  value: unknown;
  onChange: (v: unknown) => void;
  path: string;
  errors: Errors;
  refType?: 'media' | 'case_studies';
  compact?: boolean;
}

function Counter({ value, max }: { value: string; max?: number }) {
  if (!max || max > 5000) return null;
  const over = value.length > max;
  return <span className={`counter${over ? ' counter-over' : ''}`}>{value.length}/{max}</span>;
}

export function FieldInput({ name, spec, value, onChange, path, errors, refType, compact }: FieldProps) {
  const err = errors[path];
  const id = `f-${path.replace(/[^\w-]/g, '_')}`;
  const str = value === null || value === undefined ? '' : String(value);
  const common = { id, 'aria-invalid': err ? true : undefined, 'aria-describedby': err ? `${id}-err` : undefined, 'data-field': path };
  let input: React.ReactNode;

  if (refType === 'media') {
    input = <MediaPicker value={str || null} onChange={(v) => onChange(v)} inputId={id} />;
  } else if (refType === 'case_studies') {
    input = <CaseStudySelect value={str || null} onChange={(v) => onChange(v)} inputId={id} />;
  } else switch (spec.type) {
    case 'bool':
      return (
        <label className={`field field-bool${err ? ' has-error' : ''}`}>
          <input type="checkbox" {...common} checked={value === 1 || value === true} onChange={(e) => onChange(e.target.checked ? 1 : 0)} />
          <span>{label(name)}</span>
          {err ? <span className="field-error" id={`${id}-err`}>{err}</span> : null}
        </label>
      );
    case 'enum':
      input = (
        <select {...common} value={str} onChange={(e) => onChange(e.target.value || null)}>
          {!spec.required ? <option value="">—</option> : null}
          {spec.values?.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      );
      break;
    case 'int':
      input = <input type="number" inputMode="numeric" step={1} {...common} value={str} min={spec.min} max={spec.max}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
      break;
    case 'text':
    case 'css':
    case 'json':
    case 'html': {
      const rows = spec.type === 'html' && spec.profile === 'rich' ? 18 : spec.type === 'css' || spec.type === 'json' ? 10 : spec.type === 'html' ? 2 : 4;
      const mono = spec.type !== 'text';
      const v = spec.type === 'json' && value && typeof value === 'object' ? JSON.stringify(value, null, 2) : str;
      input = <textarea {...common} rows={compact ? 2 : rows} className={mono ? 'mono' : undefined} value={v} onChange={(e) => onChange(e.target.value)} spellCheck={!mono} />;
      break;
    }
    case 'stringArray': {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      input = (
        <div className="string-array" data-field={path}>
          {arr.map((s, i) => (
            <div key={i} className="string-array-row">
              <textarea rows={2} value={s} aria-label={`${label(name)} ${i + 1}`} onChange={(e) => onChange(arr.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="btn btn-sm btn-ghost" aria-label="Remove" onClick={() => onChange(arr.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          {arr.length < (spec.maxItems ?? 10) ? <button type="button" className="btn btn-sm" onClick={() => onChange([...arr, ''])}>+ Add paragraph</button> : null}
        </div>
      );
      break;
    }
    default: {
      const type = spec.type === 'email' ? 'email' : 'text';
      const placeholder = spec.type === 'date' ? 'YYYY-MM' : spec.type === 'url' ? (spec.absolute ? 'https://…' : 'https://… or /path') : spec.type === 'slug' ? 'lowercase-with-hyphens' : undefined;
      input = <input type={type} {...common} value={str} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
    }
  }

  if (compact) {
    return (
      <div className={`cell${err ? ' has-error' : ''}`}>
        {input}
        {err ? <span className="field-error" id={`${id}-err`}>{err}</span> : null}
      </div>
    );
  }
  const hint = FIELD_HINTS[name] ?? (spec.patternMsg || undefined);
  const counterValue = spec.type === 'string' || spec.type === 'text' ? str : '';
  return (
    <div className={`field${err ? ' has-error' : ''}`}>
      <label className="field-label" htmlFor={id}>
        {label(name)}{spec.required ? <span className="req" aria-label="required"> *</span> : null}
        <Counter value={counterValue} max={spec.type === 'string' || spec.type === 'text' ? spec.max : undefined} />
      </label>
      {input}
      {hint ? <span className="field-hint">{hint}</span> : null}
      {err ? <span className="field-error" id={`${id}-err`} role="alert">{err}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Groups of fields
// ---------------------------------------------------------------------------

const WIDE = new Set(['text', 'html', 'css', 'json', 'stringArray']);

export function ObjectFields({
  fields, value, onChange, errors, prefix, refs = {}, omit = [],
}: {
  fields: Record<string, FieldSpec>; value: Row; onChange: (v: Row) => void; errors: Errors; prefix?: string;
  refs?: Record<string, 'media' | 'case_studies'>; omit?: string[];
}) {
  return (
    <div className="form-grid">
      {Object.entries(fields).filter(([k]) => !omit.includes(k)).map(([k, spec]) => (
        <div key={k} className={WIDE.has(spec.type) || refs[k] ? 'span-2' : undefined}>
          <FieldInput
            name={k} spec={spec} value={value?.[k]} path={prefix ? `${prefix}.${k}` : k} errors={errors} refType={refs[k]}
            onChange={(v) => onChange({ ...value, [k]: v })}
          />
        </div>
      ))}
    </div>
  );
}

function isCompact(spec: ChildSpec) {
  return !spec.child && Object.values(spec.fields).every((f) => (f.type === 'string' && (f.max ?? 99) <= 12) || f.type === 'int');
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const out = arr.slice();
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

function blank(spec: ChildSpec): Row {
  const row: Row = {};
  for (const [k, f] of Object.entries(spec.fields)) {
    if (f.type === 'enum' && f.required) row[k] = f.values?.[0];
    else if (f.type === 'bool') row[k] = f.default ?? 0;
  }
  if (spec.child) row[spec.child.key] = [];
  return row;
}

export function ChildList({ spec, items, onChange, errors, path }: { spec: ChildSpec; items: Row[]; onChange: (v: Row[]) => void; errors: Errors; path: string }) {
  const listErr = errors[path];
  const add = () => onChange([...items, blank(spec)]);

  if (isCompact(spec)) {
    const cols = Object.keys(spec.fields);
    return (
      <fieldset className="child-list" data-child={path}>
        <legend>{label(spec.key)} <span className="muted">({items.length})</span></legend>
        {listErr ? <div className="field-error" role="alert">{listErr}</div> : null}
        <div className="table-wrap">
          <table className="compact-table">
            <thead><tr>{cols.map((c) => <th key={c}>{label(c)}</th>)}<th aria-label="Actions" /></tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td key={c}>
                      <FieldInput compact name={c} spec={spec.fields[c]} value={it[c]} path={`${path}[${i}].${c}`} errors={errors}
                        onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, [c]: v } : x)))} />
                    </td>
                  ))}
                  <td><button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove row ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {items.length < spec.maxItems ? <button type="button" className="btn btn-sm" onClick={add}>+ Add {singular(spec.key)}</button> : null}
      </fieldset>
    );
  }

  return (
    <fieldset className="child-list" data-child={path}>
      <legend>{label(spec.key)} <span className="muted">({items.length})</span></legend>
      {listErr ? <div className="field-error" role="alert">{listErr}</div> : null}
      {items.map((it, i) => (
        <div key={(it.id as string) ?? i} className="child-item">
          <div className="child-item-head">
            <span className="child-index">{i + 1}</span>
            <div className="child-actions">
              <button type="button" className="btn btn-sm btn-ghost" disabled={i === 0} aria-label="Move up" onClick={() => onChange(move(items, i, i - 1))}>↑</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={i === items.length - 1} aria-label="Move down" onClick={() => onChange(move(items, i, i + 1))}>↓</button>
              <button type="button" className="btn btn-sm btn-ghost" aria-label="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button>
            </div>
          </div>
          <ObjectFields fields={spec.fields} value={it} errors={errors} prefix={`${path}[${i}]`} refs={spec.refs}
            onChange={(v) => onChange(items.map((x, j) => (j === i ? v : x)))} />
          {spec.child ? (
            <ChildList spec={spec.child} items={(it[spec.child.key] as Row[]) ?? []} errors={errors} path={`${path}[${i}].${spec.child.key}`}
              onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, [spec.child!.key]: v } : x)))} />
          ) : null}
        </div>
      ))}
      {items.length < spec.maxItems ? <button type="button" className="btn btn-sm" onClick={add}>+ Add {singular(spec.key)}</button> : null}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Technologies
// ---------------------------------------------------------------------------

type Tech = string | { name: string; show_on_card?: number; show_on_page?: number };

export function TechEditor({ value, onChange, flags, errors, max }: { value: Tech[]; onChange: (v: Tech[]) => void; flags: boolean; errors: Errors; max: number }) {
  const [draft, setDraft] = useState('');
  const names = value.map((t) => (typeof t === 'string' ? t : t.name));
  const add = () => {
    const n = draft.trim();
    if (!n || names.some((x) => x.toLowerCase() === n.toLowerCase()) || value.length >= max) return;
    onChange([...value, flags ? { name: n, show_on_card: 1, show_on_page: 1 } : n]);
    setDraft('');
  };
  const listErr = errors.technologies ?? Object.entries(errors).find(([k]) => k.startsWith('technologies['))?.[1];
  return (
    <fieldset className="child-list" data-child="technologies">
      <legend>{label('technologies')} <span className="muted">({value.length})</span></legend>
      {listErr ? <div className="field-error" role="alert">{listErr}</div> : null}
      {flags ? (
        <div className="table-wrap">
          <table className="compact-table">
            <thead><tr><th>Name</th><th>On homepage card</th><th>On case-study page</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {value.map((t, i) => {
                const o = t as { name: string; show_on_card?: number; show_on_page?: number };
                const set = (patch: Row) => onChange(value.map((x, j) => (j === i ? { ...(x as object), ...patch } as Tech : x)));
                return (
                  <tr key={o.name}>
                    <td>{o.name}</td>
                    <td><input type="checkbox" aria-label={`${o.name} on card`} checked={o.show_on_card !== 0} onChange={(e) => set({ show_on_card: e.target.checked ? 1 : 0 })} /></td>
                    <td><input type="checkbox" aria-label={`${o.name} on page`} checked={o.show_on_page !== 0} onChange={(e) => set({ show_on_page: e.target.checked ? 1 : 0 })} /></td>
                    <td><button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove ${o.name}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="tags">
          {value.map((t, i) => (
            <span key={names[i]} className="tag">
              {names[i]}
              <button type="button" aria-label={`Remove ${names[i]}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
            </span>
          ))}
        </div>
      )}
      <div className="tag-input">
        <input value={draft} placeholder="Add a technology and press Enter" aria-label="Add technology" data-field="technologies-input"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button type="button" className="btn btn-sm" onClick={add}>Add</button>
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Pickers
// ---------------------------------------------------------------------------

export function MediaPicker({ value, onChange, inputId }: { value: string | null; onChange: (v: string | null) => void; inputId: string }) {
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<MediaItem | null>(null);
  useEffect(() => {
    if (!value) { setSelected(null); return; }
    api<{ item: MediaItem }>(`/media/${encodeURIComponent(value)}`).then((r) => setSelected(r.item)).catch(() => setSelected(null));
  }, [value]);
  useEffect(() => {
    if (open && !items) api<ListResponse<MediaItem>>('/media?kind=image&limit=100').then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [open, items]);
  return (
    <div className="media-picker" id={inputId}>
      <div className="media-picker-current">
        {selected ? <img src={selected.url} alt={selected.alt_text} /> : <span className="muted">{value ? 'Missing file' : 'No image selected'}</span>}
        <div className="media-picker-actions">
          <button type="button" className="btn btn-sm" onClick={() => setOpen(!open)}>{open ? 'Close' : value ? 'Change' : 'Choose image'}</button>
          {value ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(null)}>Remove</button> : null}
        </div>
      </div>
      {open ? (
        <div className="media-picker-grid">
          {items === null ? <span className="muted">Loading…</span> : items.length === 0 ? <span className="muted">No images yet. Upload them in the Media library.</span> : items.map((m) => (
            <button type="button" key={m.id} className={`media-thumb${m.id === value ? ' is-selected' : ''}`} onClick={() => { onChange(m.id); setOpen(false); }} title={m.original_filename}>
              <img src={m.url} alt={m.alt_text} loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CaseStudySelect({ value, onChange, inputId }: { value: string | null; onChange: (v: string | null) => void; inputId: string }) {
  const [items, setItems] = useState<Row[]>([]);
  useEffect(() => {
    api<ListResponse>('/content/case-studies?limit=100&sort=sort_order').then((r) => setItems(r.items)).catch(() => setItems([]));
  }, []);
  return (
    <select id={inputId} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">— none —</option>
      {items.map((c) => <option key={c.id as string} value={c.id as string}>{c.number_label ? `${c.number_label} · ` : ''}{c.title as string}</option>)}
    </select>
  );
}
