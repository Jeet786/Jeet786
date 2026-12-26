// DOM-level parity between the original static pages and the CMS-rendered pages.
// Pages are loaded in Chrome with JavaScript disabled, then flattened into a list
// of elements (tag + attributes as a set) and visible text runs. Comments and
// whitespace-only differences are ignored; JSON-LD is compared as parsed data.
import { readOriginal } from './original.mjs';

/** The original page plus the changes approved for Stage 6–8. */
export function expectedHtml(file) {
  let s = readOriginal(file, 'utf8');
  const slug = file.replace(/\.html$/, '');
  if (file === 'index.html') {
    // Approved: tag spelling "Semrush AIO" on every tag (prose is unchanged); no stray <br/> in the Decisionboard card.
    s = s.replace(/>SEMrush AIO</g, '>Semrush AIO<');
    s = s.replace(/(<\/div>\s*<\/div>)\s*<br\/>(\s*<div class="prod-card-tags">)/, '$1$2');
  } else {
    // Approved: clean canonical URLs (no .html) on case-study pages.
    s = s.replace(new RegExp(`(https://jeetthakur\\.co\\.in/${slug})\\.html`, 'g'), '$1');
    // Case study 03's inline copy of the cursor script is the same code as js/cursor.js.
    s = s.replace(/<script>\s*\(function\(\)\{\s*var dot=document\.getElementById\('cdot'\)[\s\S]*?<\/script>/, '<script src="js/cursor.js"></script>');
  }
  return s;
}

/** Runs in the page: flattens the DOM. */
function flatten() {
  const out = [];
  const norm = (t) => t.replace(/\s+/g, ' ').trim();
  const walk = (n, path) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) {
        const t = norm(c.textContent);
        if (t) out.push({ path, text: t });
      } else if (c.nodeType === 1) {
        const tag = c.tagName.toLowerCase();
        const attrs = {};
        for (const a of c.attributes) {
          let v = a.value;
          if (a.name === 'style') v = v.split(';').map((x) => x.replace(/\s+/g, ' ').trim().replace(/\s*:\s*/, ':')).filter(Boolean).join(';');
          else if (a.name === 'class') v = v.split(/\s+/).filter(Boolean).sort().join(' ');
          else v = norm(v);
          attrs[a.name] = v;
        }
        const p = `${path}>${tag}`;
        if (tag === 'script' && c.getAttribute('type') === 'application/ld+json') {
          let data;
          try { data = JSON.stringify(JSON.parse(c.textContent)); } catch { data = 'INVALID:' + norm(c.textContent); }
          out.push({ path: p, tag, attrs: JSON.stringify(Object.entries(attrs).sort()), jsonld: data });
          continue;
        }
        if (tag === 'style' || tag === 'script') {
          out.push({ path: p, tag, attrs: JSON.stringify(Object.entries(attrs).sort()), code: norm(c.textContent) });
          continue;
        }
        out.push({ path: p, tag, attrs: JSON.stringify(Object.entries(attrs).sort()) });
        walk(c, p);
      }
    }
  };
  walk(document.documentElement, 'html');
  return out;
}

export async function domOf(page, html) {
  await page.setContent(html, { waitUntil: 'domcontentloaded' });
  return page.evaluate(flatten);
}

/** Returns the differences (empty when identical). */
export function compare(a, b, max = 8) {
  const diffs = [];
  const n = Math.max(a.length, b.length);
  const key = (x) => (x ? JSON.stringify(x) : 'MISSING');
  for (let i = 0, j = 0; i < n && diffs.length < max; i++, j++) {
    if (key(a[i]) === key(b[j])) continue;
    diffs.push(`#${i}\n   expected ${key(a[i]).slice(0, 400)}\n   rendered ${key(b[j]).slice(0, 400)}`);
    // Resynchronise: look ahead for the next matching node in either list.
    let found = false;
    for (let k = 1; k < 40 && !found; k++) {
      if (key(a[i + k]) === key(b[j])) { i += k - 1; j -= 1; found = true; }
      else if (key(a[i]) === key(b[j + k])) { j += k - 1; i -= 1; found = true; }
    }
  }
  if (a.length !== b.length && diffs.length < max) diffs.push(`node count: expected ${a.length}, rendered ${b.length}`);
  return diffs;
}
