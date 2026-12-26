/**
 * Allowlist HTML sanitiser built on HTMLRewriter (lol-html, the parser Cloudflare
 * uses in production). Anything not explicitly allowed is removed:
 *   - unknown elements are unwrapped (their text is kept)
 *   - dangerous elements (script, style, iframe, form, ...) are removed with content
 *   - unknown attributes, all on* handlers, and unsafe URLs/styles are dropped
 *   - comments are removed
 * The allowlists were built from an inventory of the existing site, so current
 * content passes through unchanged.
 */

export type HtmlProfile = 'heading' | 'inline' | 'rich';

const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button',
  'textarea', 'select', 'option', 'noscript', 'template', 'link', 'meta', 'base', 'foreignobject', 'math',
  'audio', 'video', 'source', 'track', 'canvas', 'portal', 'use', 'animate', 'animatetransform', 'animatemotion',
  'set', 'image', 'feimage', 'title' /* removed only in heading/inline; see below */,
]);

const SVG_TAGS = [
  'svg', 'g', 'defs', 'marker', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
  'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'desc',
];

const TAGS: Record<HtmlProfile, Set<string>> = {
  heading: new Set(['br', 'em', 'span']),
  inline: new Set(['br', 'em', 'strong', 'b', 'i', 'span', 'a', 'code']),
  rich: new Set([
    'a', 'abbr', 'article', 'aside', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup', 'dd', 'del',
    'details', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img',
    'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'section', 'small', 'span', 'strong', 'sub', 'summary',
    'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul',
    ...SVG_TAGS, 'title',
  ]),
};

const COMMON_ATTRS = new Set(['class']);
const RICH_ATTRS = new Set([
  'class', 'id', 'title', 'style', 'alt', 'src', 'href', 'target', 'rel', 'width', 'height', 'colspan', 'rowspan',
  'scope', 'loading', 'decoding', 'datetime', 'cite', 'lang', 'dir', 'role',
  // SVG presentation attributes
  'viewbox', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'fill', 'stroke',
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity',
  'fill-opacity', 'stroke-opacity', 'fill-rule', 'clip-rule', 'transform', 'text-anchor', 'font-family',
  'font-size', 'font-weight', 'font-style', 'letter-spacing', 'dominant-baseline', 'alignment-baseline', 'refx',
  'refy', 'markerwidth', 'markerheight', 'markerunits', 'orient', 'marker-end', 'marker-start', 'marker-mid',
  'preserveaspectratio', 'xmlns', 'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform',
  'clip-path', 'mask', 'dx', 'dy', 'rotate', 'textlength',
]);
const HEADING_COLOUR = /^\s*color\s*:\s*var\(--[a-z0-9-]+\)\s*;?\s*$/i;
const INLINE_ATTRS = new Set(['class', 'href', 'target', 'rel']);

const URL_ATTRS = new Set(['href', 'src', 'cite']);
const FUNC_IRI_ATTRS = new Set(['marker-end', 'marker-start', 'marker-mid', 'clip-path', 'mask', 'fill', 'stroke']);

/** http(s), mailto, tel, root-relative, relative paths and #anchors. */
export function isSafeUrl(value: string, opts: { allowMailto?: boolean } = {}): boolean {
  const v = value.trim();
  if (v === '') return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(v)) return false;
  if (v.startsWith('#')) return true;
  if (v.startsWith('//')) return false; // protocol-relative
  const scheme = v.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!scheme) return true; // relative
  const s = scheme[1].toLowerCase();
  if (s === 'http' || s === 'https') {
    try { new URL(v); return true; } catch { return false; }
  }
  if (opts.allowMailto !== false && (s === 'mailto' || s === 'tel')) return true;
  return false;
}

export function isSafeStyle(value: string): boolean {
  const v = value.toLowerCase().replace(/\\/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  if (/expression\s*\(|javascript:|vbscript:|@import|(?<![-\w])behavior\s*:|-moz-binding|<\/?style/.test(v)) return false;
  // url() only for in-document references such as url(#marker)
  for (const m of v.matchAll(/url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/g)) {
    if (!m[2].trim().startsWith('#')) return false;
  }
  return true;
}

function isSafeFuncIri(value: string): boolean {
  const v = value.trim();
  if (!/url\s*\(/i.test(v)) return true; // plain colour / none
  return /^url\(\s*['"]?#[A-Za-z0-9_-]+['"]?\s*\)$/i.test(v);
}

export interface SanitizeResult {
  html: string;
  removed: string[]; // human-readable notes about what was stripped
}

export async function sanitizeHtml(input: string, profile: HtmlProfile): Promise<SanitizeResult> {
  const removed: string[] = [];
  const allowedTags = TAGS[profile];
  const allowedAttrs = profile === 'rich' ? RICH_ATTRS : profile === 'inline' ? INLINE_ATTRS : COMMON_ATTRS;
  const note = (s: string) => { if (removed.length < 50 && !removed.includes(s)) removed.push(s); };

  const rewriter = new HTMLRewriter()
    .on('*', {
      element(el) {
        const tag = el.tagName.toLowerCase();
        if (!allowedTags.has(tag)) {
          if (DROP_WITH_CONTENT.has(tag)) {
            el.remove();
            note(`<${tag}> element`);
          } else {
            el.removeAndKeepContent();
            note(`<${tag}> tag (text kept)`);
          }
          return;
        }
        const toRemove: string[] = [];
        for (const [rawName, value] of el.attributes) {
          const name = rawName.toLowerCase();
          if (name.startsWith('on')) { toRemove.push(rawName); note(`${name} handler`); continue; }
          const isAria = profile === 'rich' && /^aria-[a-z-]+$/.test(name);
          // Headings may colour a span with a theme variable only (contact heading).
          const isHeadingColour = profile === 'heading' && tag === 'span' && name === 'style' && HEADING_COLOUR.test(value);
          if (!allowedAttrs.has(name) && !isAria && !isHeadingColour) { toRemove.push(rawName); note(`${name} attribute`); continue; }
          if (URL_ATTRS.has(name)) {
            const ok = name === 'src' ? isSafeUrl(value, { allowMailto: false }) && !value.startsWith('#') : isSafeUrl(value);
            if (!ok) { toRemove.push(rawName); note(`unsafe ${name}`); continue; }
          }
          if (name === 'style' && !isSafeStyle(value)) { toRemove.push(rawName); note('unsafe style'); continue; }
          if (FUNC_IRI_ATTRS.has(name) && !isSafeFuncIri(value)) { toRemove.push(rawName); note(`unsafe ${name}`); continue; }
          if (name === 'target' && !['_blank', '_self'].includes(value)) { toRemove.push(rawName); note('target value'); continue; }
          if (name === 'class' && profile === 'heading' && !/^[a-z0-9 _-]*$/i.test(value)) { toRemove.push(rawName); continue; }
        }
        for (const n of toRemove) el.removeAttribute(n);
      },
      comments(c) {
        c.remove();
      },
    })
    .onDocument({
      doctype() { note('doctype'); },
      comments(c) { c.remove(); },
    });

  const html = await rewriter.transform(new Response(input, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })).text();
  return { html, removed };
}

/** CSS stored for a page's own <style> block (case study 03). */
export function isSafeCss(css: string): boolean {
  const v = css.toLowerCase();
  if (/<\/?\s*(style|script)|<!--|-->/.test(v)) return false;
  // Inline image data (e.g. case study 03's noise texture) cannot run script.
  return isSafeStyle(css.replace(DATA_IMAGE_URL, 'none'));
}

const DATA_IMAGE_URL = /url\(\s*(["'])data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,](?:(?!\1)[^<>])*\1\s*\)/gi;
