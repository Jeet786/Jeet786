/**
 * Thin client for the protected admin API. All validation and authorisation
 * happen on the server; this only shapes requests and surfaces errors.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { fields?: Record<string, string>; [k: string]: unknown },
  ) {
    super(message);
  }
  get fields(): Record<string, string> {
    return (this.details?.fields as Record<string, string>) ?? {};
  }
}

type Listener = () => void;
const sessionListeners = new Set<Listener>();
export function onSessionExpired(fn: Listener) {
  sessionListeners.add(fn);
  return () => { sessionListeners.delete(fn); };
}

export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; form?: FormData } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'portfolio-admin', Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, { method: opts.method ?? 'GET', headers, body, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON (e.g. Access login page) */ }
  if (!res.ok || data === null) {
    if (res.status === 401 || (res.ok && data === null)) sessionListeners.forEach((l) => l());
    const err = (data as { error?: { code: string; message: string; details?: Record<string, unknown> } })?.error;
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Request failed (${res.status}).`, err?.details as ApiError['details']);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Shapes returned by the API
// ---------------------------------------------------------------------------

export type Status = 'draft' | 'published' | 'unpublished';

export interface FieldSpec {
  type: 'string' | 'text' | 'html' | 'url' | 'email' | 'enum' | 'int' | 'bool' | 'date' | 'slug' | 'id' | 'stringArray' | 'json' | 'css';
  max?: number; min?: number; required?: boolean; values?: string[]; profile?: 'heading' | 'inline' | 'rich';
  pattern?: string; patternMsg?: string; default?: number; absolute?: boolean; maxItems?: number; itemMax?: number; kind?: 'object' | 'array';
}

export interface ChildSpec {
  key: string; maxItems: number; hasId: boolean; uniqueBy: string | null;
  fields: Record<string, FieldSpec>; refs: Record<string, 'media'>; child: ChildSpec | null;
}

export interface ResourceSpec {
  type: string; entityType: string; singletonIds: string[] | null; canCreate: boolean; canDelete: boolean;
  labelColumn: string; listColumns: string[]; sortable: string[];
  fields: Record<string, FieldSpec>; refs: Record<string, 'media' | 'case_studies'>;
  children: ChildSpec[]; technologies: { flags: boolean; maxItems: number } | null; seo: 'home' | 'case_study' | null;
}

export interface SchemaResponse {
  resources: ResourceSpec[];
  seo: Record<string, FieldSpec>;
  confirmations: { home_noindex: string };
}

export type Doc = Record<string, unknown> & { id: string; status?: Status; updated_at?: string; published_at?: string | null };

export interface ListResponse<T = Record<string, unknown>> { items: T[]; total: number; page: number; limit: number }

export interface MediaItem {
  id: string; url: string; original_filename: string; mime_type: string; kind: 'image' | 'document';
  size_bytes: number; width: number | null; height: number | null; alt_text: string; description: string | null;
  created_at: string; updated_at: string; legacy_path: string | null; r2_key: string | null;
}

export interface Enquiry {
  id: string; name: string; email: string; subject: string | null; message?: string; preview?: string;
  status: 'new' | 'read' | 'archived'; is_spam: number; created_at: string; read_at: string | null; archived_at: string | null; source_path?: string | null;
}
