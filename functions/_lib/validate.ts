import { HttpError } from './http';
import { isSafeCss, isSafeUrl, sanitizeHtml, type HtmlProfile } from './sanitize';

/** Declarative field rules. Every write goes through validateObject(). */
export type Field =
  | { type: 'string'; max: number; min?: number; required?: boolean; nullable?: boolean; pattern?: RegExp; patternMsg?: string }
  | { type: 'text'; max: number; required?: boolean; nullable?: boolean }
  | { type: 'html'; profile: HtmlProfile; max: number; required?: boolean; nullable?: boolean }
  | { type: 'url'; max?: number; required?: boolean; nullable?: boolean; absolute?: boolean }
  | { type: 'email'; required?: boolean; nullable?: boolean }
  | { type: 'enum'; values: readonly string[]; required?: boolean; nullable?: boolean }
  | { type: 'int'; min?: number; max?: number; required?: boolean; nullable?: boolean; default?: number }
  | { type: 'bool'; required?: boolean; default?: 0 | 1 }
  | { type: 'date'; required?: boolean; nullable?: boolean }
  | { type: 'slug'; required?: boolean }
  | { type: 'id'; required?: boolean; nullable?: boolean }
  | { type: 'stringArray'; maxItems: number; itemMax: number; required?: boolean }
  | { type: 'json'; max: number; required?: boolean; nullable?: boolean; kind?: 'object' | 'array' }
  | { type: 'css'; max: number; required?: boolean; nullable?: boolean };

export type Schema = Record<string, Field>;
export type Values = Record<string, string | number | null>;

export interface ValidationOutcome {
  values: Values;
  errors: Record<string, string>;
  sanitized: Record<string, string[]>; // field -> what the sanitiser removed
}

export const RESERVED_SLUGS = new Set([
  'admin', 'api', 'css', 'js', 'images', 'media', 'index', 'sitemap', 'sitemap.xml', 'robots', 'robots.txt',
  'favicon', 'cdn-cgi', 'functions', '404',
]);

// eslint-disable-next-line no-control-regex
const CONTROL_SINGLE = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_MULTI = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function isBlank(v: unknown) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/**
 * Validates `input` against `schema`.
 *  - mode 'create': required fields must be present.
 *  - mode 'replace': same as create (PUT sends the whole object).
 * Unknown keys are rejected so typos never silently drop data.
 */
export async function validateObject(
  input: unknown,
  schema: Schema,
  opts: { allowExtra?: string[]; prefix?: string } = {},
): Promise<ValidationOutcome> {
  const errors: Record<string, string> = {};
  const values: Values = {};
  const sanitized: Record<string, string[]> = {};
  const p = (k: string) => (opts.prefix ? `${opts.prefix}.${k}` : k);

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { values, errors: { [opts.prefix ?? '_']: 'Expected an object.' }, sanitized };
  }
  const obj = input as Record<string, unknown>;
  const extra = new Set(opts.allowExtra ?? []);
  for (const key of Object.keys(obj)) {
    if (!(key in schema) && !extra.has(key)) errors[p(key)] = 'Unknown field.';
  }

  for (const [key, f] of Object.entries(schema)) {
    const raw = obj[key];
    const required = 'required' in f && f.required;

    if (f.type === 'bool') {
      if (raw === undefined) { if (required) errors[p(key)] = 'Required.'; else values[key] = f.default ?? 0; continue; }
      if (typeof raw !== 'boolean' && raw !== 0 && raw !== 1) { errors[p(key)] = 'Must be true or false.'; continue; }
      values[key] = raw === true || raw === 1 ? 1 : 0;
      continue;
    }

    if (isBlank(raw)) {
      if (required) errors[p(key)] = 'Required.';
      else values[key] = f.type === 'stringArray' ? '[]' : f.type === 'int' && f.default !== undefined ? f.default : null;
      continue;
    }

    switch (f.type) {
      case 'string':
      case 'text': {
        if (typeof raw !== 'string') { errors[p(key)] = 'Must be text.'; break; }
        const v = f.type === 'string' ? raw.trim() : raw.replace(/\r\n/g, '\n').trim();
        if ((f.type === 'string' ? CONTROL_SINGLE : CONTROL_MULTI).test(v)) { errors[p(key)] = 'Contains invalid characters.'; break; }
        if (v.length > f.max) { errors[p(key)] = `Must be at most ${f.max} characters.`; break; }
        if (f.type === 'string' && f.min && v.length < f.min) { errors[p(key)] = `Must be at least ${f.min} characters.`; break; }
        if (f.type === 'string' && f.pattern && !f.pattern.test(v)) { errors[p(key)] = f.patternMsg ?? 'Invalid format.'; break; }
        values[key] = v;
        break;
      }
      case 'html': {
        if (typeof raw !== 'string') { errors[p(key)] = 'Must be text.'; break; }
        if (raw.length > f.max) { errors[p(key)] = `Must be at most ${f.max} characters.`; break; }
        const res = await sanitizeHtml(raw.trim(), f.profile);
        if (res.removed.length) sanitized[p(key)] = res.removed;
        values[key] = res.html;
        break;
      }
      case 'url': {
        if (typeof raw !== 'string') { errors[p(key)] = 'Must be a URL.'; break; }
        const v = raw.trim();
        if (v.length > (f.max ?? 2048)) { errors[p(key)] = 'URL is too long.'; break; }
        if (!isSafeUrl(v)) { errors[p(key)] = 'Must be an http(s), mailto, tel or relative URL.'; break; }
        if (f.absolute && !/^https?:\/\//i.test(v)) { errors[p(key)] = 'Must be a full http(s) URL.'; break; }
        values[key] = v;
        break;
      }
      case 'email': {
        if (typeof raw !== 'string' || raw.length > 254 || !EMAIL.test(raw.trim())) { errors[p(key)] = 'Must be a valid email address.'; break; }
        values[key] = raw.trim();
        break;
      }
      case 'enum': {
        if (typeof raw !== 'string' || !f.values.includes(raw)) { errors[p(key)] = `Must be one of: ${f.values.join(', ')}.`; break; }
        values[key] = raw;
        break;
      }
      case 'int': {
        if (typeof raw !== 'number' || !Number.isInteger(raw)) { errors[p(key)] = 'Must be a whole number.'; break; }
        if (f.min !== undefined && raw < f.min) { errors[p(key)] = `Must be at least ${f.min}.`; break; }
        if (f.max !== undefined && raw > f.max) { errors[p(key)] = `Must be at most ${f.max}.`; break; }
        values[key] = raw;
        break;
      }
      case 'date': {
        if (typeof raw !== 'string' || !DATE.test(raw.trim())) { errors[p(key)] = 'Use YYYY, YYYY-MM or YYYY-MM-DD.'; break; }
        values[key] = raw.trim();
        break;
      }
      case 'slug': {
        if (typeof raw !== 'string' || raw.length > 120 || !SLUG.test(raw)) { errors[p(key)] = 'Use lowercase letters, numbers and single hyphens.'; break; }
        if (RESERVED_SLUGS.has(raw)) { errors[p(key)] = 'This URL is reserved.'; break; }
        values[key] = raw;
        break;
      }
      case 'id': {
        if (typeof raw !== 'string' || !ID.test(raw)) { errors[p(key)] = 'Invalid id.'; break; }
        values[key] = raw;
        break;
      }
      case 'stringArray': {
        if (!Array.isArray(raw)) { errors[p(key)] = 'Must be a list.'; break; }
        if (raw.length > f.maxItems) { errors[p(key)] = `At most ${f.maxItems} items.`; break; }
        const items: string[] = [];
        for (const it of raw) {
          if (typeof it !== 'string' || CONTROL_MULTI.test(it) || it.trim().length === 0 || it.length > f.itemMax) {
            errors[p(key)] = `Each item must be non-empty text up to ${f.itemMax} characters.`;
            break;
          }
          items.push(it.trim());
        }
        values[key] = JSON.stringify(items);
        break;
      }
      case 'json': {
        let parsed: unknown = raw;
        if (typeof raw === 'string') {
          try { parsed = JSON.parse(raw); } catch { errors[p(key)] = 'Must be valid JSON.'; break; }
        }
        if (f.kind === 'object' && (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))) { errors[p(key)] = 'Must be a JSON object.'; break; }
        if (f.kind === 'array' && !Array.isArray(parsed)) { errors[p(key)] = 'Must be a JSON array.'; break; }
        const s = JSON.stringify(parsed);
        if (s.length > f.max) { errors[p(key)] = 'JSON is too large.'; break; }
        if (/<\/script/i.test(s)) { errors[p(key)] = 'JSON may not contain </script>.'; break; }
        values[key] = s;
        break;
      }
      case 'css': {
        if (typeof raw !== 'string') { errors[p(key)] = 'Must be text.'; break; }
        if (raw.length > f.max) { errors[p(key)] = `Must be at most ${f.max} characters.`; break; }
        if (!isSafeCss(raw)) { errors[p(key)] = 'CSS contains disallowed content (imports, external url(), scripts).'; break; }
        values[key] = raw;
        break;
      }
    }
  }
  return { values, errors, sanitized };
}

export function throwIfErrors(errors: Record<string, string>) {
  if (Object.keys(errors).length) {
    throw new HttpError(422, 'validation_failed', 'Some fields are invalid.', { fields: errors });
  }
}

export function parsePaging(url: URL, maxLimit = 100) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '25', 10) || 25, 1), maxLimit);
  const page = Math.max(parseInt(url.searchParams.get('page') ?? '1', 10) || 1, 1);
  return { limit, page, offset: (page - 1) * limit };
}

/** Escapes LIKE wildcards; the value itself is still passed as a bound parameter. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
