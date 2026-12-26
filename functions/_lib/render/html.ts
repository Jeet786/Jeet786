/** Escaping helpers for the public page templates. */
type Row = Record<string, unknown>;

/** Text content. */
export const esc = (s: unknown): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Attribute values (always double-quoted). */
export const attr = (s: unknown): string => esc(s).replace(/"/g, '&quot;');

/** JSON inside <script>: cannot close the element or start a comment. */
export function scriptJson(v: unknown, indent = 2): string {
  return JSON.stringify(v, null, indent)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatAmount(amount: number, locale: string): string {
  try { return amount.toLocaleString(locale); } catch { return String(amount); }
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
export const has = (v: unknown): boolean => typeof v === 'string' ? v.trim() !== '' : v != null;
export const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
export const names = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : str((x as Row)?.name))) : []);
