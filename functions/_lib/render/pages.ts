/**
 * Public page templates. They reproduce the markup of the approved static site
 * from published documents; parts that are fixed by decision (hidden in-page
 * panels, the contact form markup, footer icons) come from the generated
 * fragments in functions/_generated/fixed.ts.
 */
import { CONTACT_FORM, CS_PANELS, ICONS, PROD_CS_PAGE } from '../../_generated/fixed';
import type { MediaRow, SiteData } from './data';
import { attr, esc, formatAmount, has, names, pad2, rows, scriptJson, str } from './html';

type Row = Record<string, unknown>;

export const SITE_URL = 'https://jeetthakur.co.in';
const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=Inter:wght@300;400;500;600&family=JetBrains+Mono:wght@400;500&display=swap';
const BLUE_TAG = 'color:var(--ac3);background:rgba(123,164,199,.08);border-color:rgba(123,164,199,.25);';
const SR_ONLY = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;';

export interface RenderContext {
  data: SiteData;
  /** URL of a media file as used in page markup (relative for static files). */
  mediaSrc: (m: MediaRow) => string;
  /** Absolute URL, for metadata. */
  mediaAbs: (m: MediaRow) => string;
  /** Private preview: a banner and data-preview on <html>. */
  preview?: string;
}

export const caseStudyUrl = (slug: string) => `${SITE_URL}/${slug}`;

function media(ctx: RenderContext, id: unknown): MediaRow | null {
  return typeof id === 'string' ? ctx.data.media.get(id) ?? null : null;
}

function img(ctx: RenderContext, id: unknown, cls: string, alt?: string, extra = ''): string {
  const m = media(ctx, id);
  if (!m) return '';
  // Uploaded images carry their size (no layout shift); the original static images are kept as authored.
  const size = m.r2_key && m.width && m.height ? ` width="${m.width}" height="${m.height}"` : '';
  return `<img src="${attr(ctx.mediaSrc(m))}" alt="${attr(alt ?? m.alt_text)}" class="${cls}"${size}${extra}/>`;
}

function previewBanner(ctx: RenderContext): string {
  if (!ctx.preview) return '';
  return `\n<div role="status" style="position:fixed;left:12px;bottom:12px;z-index:2147483647;background:#e8a045;color:#1a1208;font:600 12px/1.4 Inter,system-ui,sans-serif;padding:8px 12px;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.45);max-width:calc(100vw - 24px);">Private preview: ${esc(ctx.preview)}. Not visible to the public.</div>`;
}

// ---------------------------------------------------------------------------
// <head>
// ---------------------------------------------------------------------------

interface HeadOptions {
  kind: 'home' | 'case';
  seo: Row | null;
  title: string;
  description: string | null;
  canonical: string;
  ogType: string;
  ogTitle: string;
  jsonld: unknown;
  styles?: string;
  stylesheet?: string | null;
}

function head(ctx: RenderContext, o: HeadOptions): string {
  const s = o.seo ?? {};
  const profile = ctx.data.profile ?? {};
  const desc = has(s.meta_description) ? str(s.meta_description) : o.description;
  const robots = `${s.robots_index === 0 ? 'noindex' : 'index'}, ${s.robots_follow === 0 ? 'nofollow' : 'follow'}`;
  const canonical = has(s.canonical_url) ? str(s.canonical_url) : o.canonical;
  const ogImg = media(ctx, s.og_image_media_id);
  const ogTitle = has(s.og_title) ? str(s.og_title) : o.ogTitle;
  const ogDesc = has(s.og_description) ? str(s.og_description) : desc;
  const twTitle = has(s.twitter_title) ? str(s.twitter_title) : ogTitle;
  const twDesc = has(s.twitter_description) ? str(s.twitter_description) : ogDesc;
  const L: string[] = ['<meta charset="UTF-8"/>', '<meta name="viewport" content="width=device-width, initial-scale=1.0"/>', `<title>${esc(o.title)}</title>`];
  if (desc) L.push(`<meta name="description" content="${attr(desc)}"/>`);
  if (o.kind === 'case') L.push('');
  if (has(s.meta_keywords)) L.push(`<meta name="keywords" content="${attr(s.meta_keywords)}"/>`);
  if (o.kind === 'home') L.push(`<meta name="author" content="${attr(profile.full_name)}"/>`);
  L.push(`<meta name="robots" content="${robots}"/>`);
  if (o.kind === 'home') L.push(`<link rel="canonical" href="${attr(canonical)}"/>`);
  L.push(`<meta property="og:type" content="${attr(has(s.og_type) ? s.og_type : o.ogType)}"/>`);
  L.push(`<meta property="og:title" content="${attr(ogTitle)}"/>`);
  if (ogDesc) L.push(`<meta property="og:description" content="${attr(ogDesc)}"/>`);
  L.push(`<meta property="og:url" content="${attr(canonical)}"/>`);
  L.push(`<meta property="og:site_name" content="${attr(ctx.data.siteName)}"/>`);
  if (ogImg) {
    L.push(`<meta property="og:image" content="${attr(ctx.mediaAbs(ogImg))}"/>`);
    if (has(s.og_image_alt)) L.push(`<meta property="og:image:alt" content="${attr(s.og_image_alt)}"/>`);
  }
  L.push(`<meta name="twitter:card" content="${attr(has(s.twitter_card) ? s.twitter_card : 'summary')}"/>`);
  L.push(`<meta name="twitter:title" content="${attr(twTitle)}"/>`);
  if (twDesc) L.push(`<meta name="twitter:description" content="${attr(twDesc)}"/>`);
  if (ogImg) L.push(`<meta name="twitter:image" content="${attr(ctx.mediaAbs(ogImg))}"/>`);
  if (o.kind === 'case') L.push(`<link rel="canonical" href="${attr(canonical)}"/>`);
  if (o.kind === 'home') {
    L.push('<link rel="icon" type="image/png" href="images/favicon.png">');
    L.push('<link rel="preconnect" href="https://fonts.googleapis.com">');
  }
  L.push(`<link href="${FONTS}" rel="stylesheet">`);
  if (o.kind === 'home') L.push('');
  if (o.styles) L.push(o.styles);
  if (o.jsonld) L.push(`<script type="application/ld+json">\n${scriptJson(o.jsonld)}\n</script>`);
  if (o.stylesheet) L.push(`  <link rel="stylesheet" href="${attr(o.stylesheet)}">`);
  return `<head>\n${L.join('\n')}\n</head>`;
}

// ---------------------------------------------------------------------------
// Homepage
// ---------------------------------------------------------------------------

function section(d: SiteData, id: string): Row | null {
  const s = d.sections[id];
  return s && s.is_visible !== 0 ? s : null;
}

function visibleConsultation(d: SiteData): Row[] {
  return d.consultation.filter((c) => c.is_visible !== 0);
}

/** The homepage JSON-LD keeps its authored text; offer prices follow the published consultation cards. */
function homeJsonLd(d: SiteData, stored: unknown): unknown {
  if (!stored || typeof stored !== 'object') return stored ?? null;
  const ld = JSON.parse(JSON.stringify(stored)) as Row;
  const graph = Array.isArray(ld['@graph']) ? (ld['@graph'] as Row[]) : [ld];
  const cards = new Map(d.consultation.map((c) => [str(c.title), c]));
  for (const node of graph) {
    if (!Array.isArray(node.offers)) continue;
    node.offers = (node.offers as Row[]).flatMap((o) => {
      const c = cards.get(str(o.name));
      if (!c) return [o];
      if (c.is_visible === 0 || !section(d, 'consultation')) return [];
      return [{ ...o, priceCurrency: c.base_currency, price: String(c.base_price) }];
    });
  }
  return ld;
}

function nav(d: SiteData): string {
  const items: [string, string][] = [['about', 'About'], ['work', 'Work'], ['products', 'Products'], ['experience', 'Experience'], ['consultation', 'Consultation'], ['contact', 'Contact']];
  const shown = items.filter(([id]) => section(d, id));
  const contact = section(d, 'contact');
  return `<nav>
  <a href="#hero" class="nlogo"><span class="nldot"></span>${esc(d.profile?.full_name)}</a>
  <ul class="nlinks">
${shown.map(([id, label]) => `    <li><a href="#${id}">${label}</a></li>`).join('\n')}
  </ul>
${contact ? '  <a href="#contact" class="ncta">Hire Me</a>\n' : ''}  <button class="hamburger" id="hbtn" aria-label="Menu"><span></span><span></span><span></span></button>
</nav>
<div class="mobile-menu" id="mmenu">
${shown.map(([id, label]) => `  <a href="#${id}" onclick="closeMM()">${label}</a>`).join('\n')}
${contact ? '  <a href="#contact" onclick="closeMM()" class="m-cta">Hire Me</a>\n' : ''}</div>`;
}

function hero(ctx: RenderContext): string {
  const p = ctx.data.profile!;
  const badge = has(p.hero_badge) ? str(p.hero_badge) : [p.professional_title, p.location].filter(has).join(' · ');
  const photo = img(ctx, p.hero_image_media_id, 'hero-photo', has(p.hero_image_alt) ? str(p.hero_image_alt) : undefined);
  return `<section id="hero" class="wrap">
  <div class="hg hg1"></div><div class="hg hg2"></div>
  <div class="hero-inner">
${photo ? `    <div class="hero-photo-wrap">
      <div class="hero-photo-frame">
        ${photo}
        <div class="hero-photo-glow"></div>
      </div>
    </div>
` : ''}    <div class="hero-content">
${has(p.seo_summary) ? `      <p style="${SR_ONLY}">${esc(p.seo_summary)}</p>\n` : ''}      <div class="hbadge"><span class="bdot"></span>${esc(badge)}</div>
      <h1 class="htitle">${str(p.hero_headline_html)}</h1>
      <p class="hsub">${esc(p.hero_intro)}</p>
${has(p.hero_cta_label) ? `      <div class="hbtns">
        <a href="${attr(has(p.hero_cta_href) ? p.hero_cta_href : '#work')}" class="btn-primary">${esc(p.hero_cta_label)}</a>
      </div>
` : ''}${has(p.hero_scroll_hint) ? `      <div class="scrollhint"><span class="sline"></span>${esc(p.hero_scroll_hint)}</div>\n` : ''}    </div>
  </div>
</section>`;
}

function about(d: SiteData): string {
  const s = section(d, 'about');
  const skills = d.skills && d.skills.is_visible !== 0 ? d.skills : null;
  if (!s && !skills) return '';
  const cards = rows(d.profile?.about_cards);
  const cats = rows(skills?.categories);
  const left = s ? `    <div>
${has(s.eyebrow) ? `      <p class="ey">${esc(s.eyebrow)}</p>\n` : ''}${has(s.heading_html) ? `      <h2 class="st">${str(s.heading_html)}</h2>\n` : ''}${has(d.profile?.about_lead) ? `      <p class="sd">${esc(d.profile!.about_lead)}</p>\n` : ''}${cards.length ? `      <div class="qa-grid">
${cards.map((c, i) => `        <div class="qa-card" onclick="this.classList.toggle('open')">
          <div class="qa-card-num">${pad2(i + 1)} / ${pad2(cards.length)}</div>
          <div class="qa-card-q">${esc(c.question)}</div>
          <div class="qa-card-a">${esc(c.answer)}</div>
          <div class="qa-card-hint">Click to reveal</div>
        </div>`).join('\n')}
      </div>
` : ''}    </div>` : '    <div></div>';
  const right = skills ? `    <div>
${has(skills.eyebrow) ? `      <p class="ey">${esc(skills.eyebrow)}</p>\n` : ''}      <div class="skl">
${cats.map((c, i) => `        <div class="ski"><div class="skinum">${pad2(i + 1)}</div><div><div class="skinm">${esc(c.name)}</div><div class="skipills">${rows(c.skills).map((k) => `<span class="pill">${esc(k.name)}</span>`).join('')}</div></div></div>`).join('\n')}
      </div>
    </div>` : '';
  return `<!-- ABOUT -->
<section id="about"><div class="wrap">
  <div class="agrid reveal">
${left}
${right}
  </div>
</div></section>`;
}

function cardTags(cs: Row): string[] {
  return rows(cs.technologies).filter((t) => t.show_on_card === 1)
    .sort((a, b) => Number(a.card_order) - Number(b.card_order)).map((t) => str(t.name));
}
function pageTags(cs: Row): string[] {
  return rows(cs.technologies).filter((t) => t.show_on_page === 1)
    .sort((a, b) => Number(a.page_order) - Number(b.page_order)).map((t) => str(t.name));
}

function work(d: SiteData): string {
  const s = section(d, 'work');
  if (!s) return '';
  const cards = d.caseStudies.filter((c) => c.show_in_work_grid !== 0);
  return `<!-- CASE STUDIES -->
<section id="work"><div class="wrap">
  <div class="whdr reveal">
${has(s.eyebrow) ? `    <p class="ey">${esc(s.eyebrow)}</p>\n` : ''}${has(s.heading_html) ? `    <h2 class="st">${str(s.heading_html)}</h2>\n` : ''}${has(s.lead) ? `    <p style="color:var(--muted);font-size:.85rem;font-family:var(--fb);line-height:1.7;margin-top:.5rem;font-weight:300;">${esc(s.lead)}</p>\n` : ''}  </div>
  <div class="flip-grid reveal rd1">
${cards.map((c, i) => `
    <div class="flip-card">
      <div class="flip-inner">
        <div class="flip-front">
          <div class="fc-num">${esc(has(c.number_label) ? c.number_label : pad2(i + 1))}</div>
          <div class="fc-title">${esc(c.title)}</div>
          <div class="fc-tags">${cardTags(c).map((t) => `<span class="fc-tag">${esc(t)}</span>`).join('')}</div>
          <div class="fc-hint">Hover to preview</div>
        </div>
        <div class="flip-back">
          <div class="fc-back-label">Overview</div>
${has(c.card_overview) ? `          <div class="fc-overview">${esc(c.card_overview)}</div>\n` : ''}          <a class="fc-link" href="${attr(`${str(c.slug)}.html`)}" target="_blank">${esc(has(c.card_cta_label) ? c.card_cta_label : 'Read the case study →')}</a>
        </div>
      </div>
    </div>`).join('\n')}
  </div>
</div></section>`;
}

function projectCard(ctx: RenderContext, p: Row): string {
  const blue = p.accent === 'blue';
  const wide = p.layout === 'wide';
  const style = [wide ? 'grid-column:1/-1;' : '', blue ? 'border-color:rgba(123,164,199,.25);position:relative;' : ''].join('');
  const versions = rows(p.highlights);
  const tags = names(p.technologies);
  const cs = typeof p.case_study_id === 'string' ? ctx.data.caseStudies.find((c) => c.id === p.case_study_id) : null;
  const href = cs ? `${str(cs.slug)}.html` : str(p.cta_url);
  const ctaStyle = blue ? ' style="color:var(--ac3);border-color:rgba(123,164,199,.3);"' : '';
  const versionsHtml = (indent: string, extraStyle: string) => versions.length ? `${indent}<div class="prod-versions"${extraStyle}>
${versions.map((v) => `${indent}  <div class="prod-version">
${indent}    <span class="prod-version-tag"${v.style === 'blue' ? ` style="${BLUE_TAG}"` : ''}>${esc(v.label)}</span>
${indent}    <span class="prod-version-text">${str(v.body_html)}</span>
${indent}  </div>`).join('\n')}
${indent}</div>\n` : '';
  const tagsHtml = (indent: string, extraStyle: string) => tags.length ? `${indent}<div class="prod-card-tags"${extraStyle}>
${indent}  ${tags.map((t) => `<span class="prod-tag">${esc(t)}</span>`).join('')}
${indent}</div>\n` : '';
  const body = wide ? `      <div class="prod-card-wide-body">
        <div>
          <p class="prod-card-desc">${esc(p.description)}</p>
${tagsHtml('          ', ' style="margin-bottom:0;"')}        </div>
${versionsHtml('        ', ' style="margin-bottom:0;"')}      </div>
` : `      <p class="prod-card-desc">${esc(p.description)}</p>
${versionsHtml('      ', '')}${tagsHtml('      ', '')}`;
  const footer = has(p.cta_label) && href ? `      <div class="prod-card-footer"${wide && p.project_group === 'freelance' ? ' style="padding-top:1.4rem;"' : ''}>
        <a href="${attr(href)}" target="_blank" rel="noopener noreferrer" class="prod-cs-btn"${ctaStyle}>${esc(p.cta_label)}</a>
      </div>
` : '';
  const thumb = img(ctx, p.thumbnail_media_id, 'prod-card-thumb', undefined, ' loading="lazy"');
  return `    <div class="prod-card"${style ? ` style="${style}"` : ''}>
${blue ? '      <div style="position:absolute;top:0;left:0;right:0;height:2px;background:linear-gradient(90deg,var(--ac3),rgba(123,164,199,.2));border-radius:.85rem .85rem 0 0;"></div>\n' : ''}${thumb ? `      ${thumb}\n` : ''}      <div class="prod-card-header">
        <div>
          <div class="prod-card-org">${esc(p.category_label)}</div>
          <div class="prod-card-title">${esc(p.name)}</div>
        </div>
${has(p.badge_label) ? `        <span class="prod-card-badge${p.badge_style === 'blue' ? ' blue' : ''}">${esc(p.badge_label)}</span>\n` : ''}      </div>
${body}${footer}    </div>`;
}

function products(ctx: RenderContext): string {
  const d = ctx.data;
  const s = section(d, 'products');
  if (!s) return '';
  const extra = (s.extra_json && typeof s.extra_json === 'object' ? s.extra_json : {}) as Row;
  const labels = (extra.group_labels ?? {}) as Row;
  const groups = (['employment', 'freelance'] as const).map((g) => ({ g, items: d.projects.filter((p) => p.project_group === g) })).filter((x) => x.items.length);
  const divider = (label: unknown) => `    <div class="prod-type-divider"><div class="prod-type-divider-line"></div><span class="prod-type-label">${esc(label)}</span><div class="prod-type-divider-line"></div></div>`;
  return `<!-- PRODUCTS WORKED ON -->
${has(extra.bridge_text) ? `<div class="section-bridge">${esc(extra.bridge_text)}</div>\n` : ''}<section id="products"><div class="wrap">
  <div class="reveal">
${has(s.eyebrow) ? `    <p class="ey">${esc(s.eyebrow)}</p>\n` : ''}${has(s.heading_html) ? `    <h2 class="st">${str(s.heading_html)}</h2>\n` : ''}${has(s.lead) ? `    <p class="sd">${esc(s.lead)}</p>\n` : ''}  </div>
  <div class="prod-grid reveal rd1">
${groups.map(({ g, items }) => `
${has(labels[g]) ? `${divider(labels[g])}\n\n` : ''}${items.map((p) => projectCard(ctx, p)).join('\n\n')}
`).join('')}
  </div>
</div></section>`;
}

function experience(d: SiteData): string {
  const s = section(d, 'experience');
  if (!s) return '';
  const card = (e: Row) => {
    const groups = rows(e.sections);
    const period = has(e.period_label) ? str(e.period_label) : `${str(e.start_date).slice(0, 4)} to ${e.is_current === 1 || !has(e.end_date) ? 'Present' : str(e.end_date).slice(0, 4)}`;
    let first = true;
    const desc = groups.map((g) => {
      const items = rows(g.items);
      let out = '';
      if (has(g.heading)) { out += `        <div class="elbl"${first ? '' : ' style="margin-top:1.2rem;"'}>${esc(g.heading)}</div>\n`; }
      first = false;
      if (items.length) out += `        <div class="olist">\n${items.map((it) => `          <div class="oitem">${esc(it.text)}</div>`).join('\n')}\n        </div>\n`;
      return out;
    }).join('');
    const tags = names(e.technologies);
    return `    <div class="exp-card">
      <div class="exp-card-top">
        <span class="exp-card-period">${esc(period)}</span>
${has(e.badge_label) ? `        <span class="exp-card-badge">${esc(e.badge_label)}</span>\n` : ''}      </div>
      <div class="exp-card-co">${esc(e.company)}</div>
      <div class="exp-card-role">${esc(e.role_title)}</div>
      <div class="exp-card-desc">
${desc}      </div>
${tags.length ? `      <div class="exp-card-tags">
        ${tags.map((t) => `<span class="exp-tag">${esc(t)}</span>`).join('')}
      </div>
` : ''}    </div>`;
  };
  return `<!-- EXPERIENCE -->
<section id="experience"><div class="wrap">
  <div class="reveal">
${has(s.eyebrow) ? `    <p class="ey">${esc(s.eyebrow)}</p>\n` : ''}${has(s.heading_html) ? `    <h2 class="st">${str(s.heading_html)}</h2>\n` : ''}  </div>

  <div class="exp-cards reveal rd1">

${d.experience.map(card).join('\n\n')}

  </div>

</div></section>`;
}

export function basePrice(c: Row): string {
  return `${str(c.base_currency_symbol)}${formatAmount(Number(c.base_price), str(c.base_locale) || 'en-IN')}`;
}

function consultation(d: SiteData): string {
  const s = section(d, 'consultation');
  if (!s) return '';
  const cards = visibleConsultation(d);
  const extra = (s.extra_json && typeof s.extra_json === 'object' ? s.extra_json : {}) as Row;
  const template = has(extra.subtitle_template) ? str(extra.subtitle_template) : null;
  const lead = template && cards[0] ? template.replace('{price}', basePrice(cards[0])) : str(s.lead);
  return `<!-- CONSULTATION -->
<section id="consultation"><div class="wrap">
  <div class="reveal">
${has(s.eyebrow) ? `    <p class="ey">${esc(s.eyebrow)}</p>\n` : ''}${has(s.heading_html) ? `    <h2 class="st">${str(s.heading_html)}</h2>\n` : ''}${has(lead) ? `    <p class="sd" id="consult-subtitle">${esc(lead)}</p>\n` : ''}  </div>
  <div class="consult-grid reveal rd1">
${cards.map((c, i) => `    <div class="consult-card">
${has(c.icon) ? `      <div class="consult-icon">${esc(c.icon)}</div>\n` : ''}      <div class="consult-title">${esc(c.title)}</div>
      <div class="consult-desc">${esc(c.description)}</div>
      <div class="consult-footer">
        <div class="consult-price" id="consult-price-${i + 1}"><span class="consult-rupee">${esc(c.base_currency_symbol)}</span>${esc(formatAmount(Number(c.base_price), str(c.base_locale) || 'en-IN'))} <span class="consult-per">/ ${esc(c.duration_label)}</span></div>
${has(c.availability_label) ? `        <div class="consult-when">${esc(c.availability_label)}</div>\n` : ''}      </div>
      <a href="${attr(c.booking_url)}" target="_blank" class="consult-btn">${esc(c.cta_label)}</a>
    </div>`).join('\n')}
  </div>
</div></section>`;
}

function contact(d: SiteData): string {
  const s = section(d, 'contact');
  if (!s) return '';
  const p = d.profile!;
  const heading = has(p.contact_heading_html) ? str(p.contact_heading_html) : str(s.heading_html);
  const paras = Array.isArray(p.contact_paragraphs) ? (p.contact_paragraphs as unknown[]).map(str) : [];
  return `<!-- CONTACT -->
<section id="contact"><div class="wrap">
  <div class="cglow"></div>
  <div class="reveal">
    <div class="contact-layout">
      <div class="contact-left">
${has(s.eyebrow) ? `        <p class="ey">${esc(s.eyebrow)}</p>\n` : ''}${heading ? `        <h2 class="ctbig">${heading}</h2>\n` : ''}${paras.map((t) => `        <p class="csub">${esc(t)}</p>`).join('\n')}
      </div>
      <div class="contact-right">
        ${CONTACT_FORM.replace('{{response_note}}', esc(p.contact_response_note))}
      </div>
    </div>
  </div>
</div></section>`;
}

function footer(d: SiteData): string {
  const p = d.profile!;
  const links = rows(p.social_links).filter((l) => l.show_in_footer !== 0);
  const generic = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  return `<footer>
${has(p.footer_text) ? `  <p>${esc(p.footer_text)}</p>\n` : ''}  <div class="footer-social">
${links.map((l) => `    <a href="${attr(l.url)}" target="_blank" title="${attr(l.label)}" aria-label="${attr(l.label)}">
      ${ICONS[str(l.platform)] ?? ICONS[str(l.label).toLowerCase()] ?? generic}
    </a>`).join('\n')}
  </div>
</footer>`;
}

export function canRenderHome(d: SiteData): boolean {
  return !!d.profile;
}

export function renderHome(ctx: RenderContext): string {
  const d = ctx.data;
  const p = d.profile!;
  const seo = (p.seo ?? null) as Row | null;
  const title = has(seo?.seo_title) ? str(seo!.seo_title) : `${str(p.full_name)} | ${str(p.professional_title)}`;
  return `<!DOCTYPE html>
<html lang="en"${ctx.preview ? ' data-preview="1"' : ''}>
${head(ctx, {
    kind: 'home', seo, title, description: has(p.hero_intro) ? str(p.hero_intro) : null, canonical: `${SITE_URL}/`,
    ogType: 'profile', ogTitle: title, jsonld: homeJsonLd(d, seo?.jsonld_json), stylesheet: 'css/main.css',
  })}
<body>${previewBanner(ctx)}

<div id="scroll-progress"></div>
<div id="cdot"></div>
<div id="cring"></div>

${nav(d)}

<main>

<!-- HERO -->
${hero(ctx)}


${about(d)}

${work(d)}



${products(ctx)}


<!-- DECISIONBOARD COMBINED CASE STUDY PAGE -->
${PROD_CS_PAGE}


${experience(d)}

${consultation(d)}

${contact(d)}

</main>

${footer(d)}

<!-- CASE STUDY PAGES -->

${CS_PANELS}



  <script src="js/main.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Case-study pages
// ---------------------------------------------------------------------------

/** Prev/next order: the standard case studies, in their published order. */
export function caseSequence(d: SiteData): Row[] {
  return d.caseStudies.filter((c) => c.layout !== 'standalone');
}

function navLabel(c: Row): string {
  const t = `${str(c.title).slice(0, 35)}...`;
  return has(c.number_label) ? `${str(c.number_label)}. ${t}` : t;
}

function caseJsonLd(ctx: RenderContext, cs: Row, seo: Row | null, url: string): unknown {
  if (seo?.jsonld_json && typeof seo.jsonld_json === 'object') return seo.jsonld_json;
  const p = ctx.data.profile ?? {};
  const desc = has(seo?.meta_description) ? str(seo!.meta_description) : has(cs.summary) ? str(cs.summary) : undefined;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article', headline: str(cs.title), ...(desc ? { description: desc } : {}),
        author: { '@type': 'Person', name: str(p.full_name), url: SITE_URL, jobTitle: str(p.professional_title) },
        url, inLanguage: 'en',
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Portfolio', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: str(cs.title), item: url },
        ],
      },
    ],
  };
}

export function renderCaseStudy(ctx: RenderContext, cs: Row): string {
  const d = ctx.data;
  const p = d.profile ?? {};
  const seo = (cs.seo ?? null) as Row | null;
  const url = caseStudyUrl(str(cs.slug));
  const title = has(seo?.seo_title) ? str(seo!.seo_title) : `${str(cs.title)} | ${str(p.full_name)} | ${str(p.professional_title)}`;
  const styles = has(cs.extra_css) ? str(cs.extra_css).split('\n/* ---- */\n').map((css) => `<style>${css}</style>`).join('\n') : undefined;
  const sheet = cs.stylesheet === 'none' ? null : str(cs.stylesheet) || 'css/case-study.css';
  const headHtml = head(ctx, {
    kind: 'case', seo, title, description: has(cs.summary) ? str(cs.summary) : null, canonical: url,
    ogType: 'article', ogTitle: `${str(cs.title)} | ${str(p.full_name)}`, jsonld: caseJsonLd(ctx, cs, seo, url), styles, stylesheet: sheet,
  });
  const topbar = (arrow: string) => `<nav class="cs-topbar">
  <a href="index.html" class="cs-back-home">${arrow} Back to portfolio</a>
  <span class="cs-logo">${esc(p.full_name)}</span>
</nav>`;
  const heroImg = img(ctx, cs.hero_media_id, 'cs-hero-img', undefined, ' style="display:block;width:100%;height:auto;border-radius:.75rem;margin:0 0 2rem;"');
  const open = `<!DOCTYPE html>
<html lang="en"${ctx.preview ? ' data-preview="1"' : ''}>
${headHtml}
<body>${previewBanner(ctx)}

<div id="cdot"></div>
<div id="cring"></div>

`;
  if (cs.layout === 'standalone') {
    return `${open}${topbar('&#8592;')}

<div class="wrap">
${heroImg ? `${heroImg}\n` : ''}${str(cs.body_html)}
</div>



  <script src="js/cursor.js"></script>
</body>
</html>
`;
  }
  // Migrated bodies end by closing the two wrappers they were cut from; those are kept
  // exactly as authored (case study 03 has two unclosed divs in the original, so its
  // prev/next bar sits deeper; preserving that keeps the page identical). A body
  // without those closing tags (a new case study) gets whatever it leaves open closed.
  const body = str(cs.body_html);
  const net = (body.match(/<div\b/gi) ?? []).length - (body.match(/<\/div>/gi) ?? []).length;
  const closesWrappers = /<\/div>\n {4}<\/div>\s*$/.test(body);
  const closers = closesWrappers ? 0 : Math.max(0, net + 2);
  const seq = caseSequence(d);
  const i = seq.findIndex((c) => c.id === cs.id);
  const prev = i > 0 ? seq[i - 1] : null;
  const next = i >= 0 && i < seq.length - 1 ? seq[i + 1] : null;
  const tags = pageTags(cs);
  return `${open}${topbar('←')}

<div class="cs-standalone-wrap">
  <div class="cs-page-inner">

      <div class="cs-page-header">
${has(cs.number_label) ? `        <div class="cs-page-num">${esc(cs.number_label)} /</div>\n` : ''}        <h1 class="cs-page-title">${esc(cs.title)}</h1>
${has(cs.summary) ? `        <p class="cs-page-short">${esc(cs.summary)}</p>\n` : ''}${tags.length ? `        <div class="cs-page-tags">${tags.map((t) => `<span class="cchip">${esc(t)}</span>`).join('')}</div>\n` : ''}      </div>
${heroImg ? `      ${heroImg}\n` : ''}      <div class="cs-page-body">
        ${body}${'\n    </div>'.repeat(closers)}

  <div class="cs-nav">
    ${prev ? `<a href="${attr(`${str(prev.slug)}.html`)}" class="cs-nav-btn">← ${esc(navLabel(prev))}</a>` : '<span></span>'}
    ${next ? `<a href="${attr(`${str(next.slug)}.html`)}" class="cs-nav-btn">${esc(navLabel(next))} →</a>` : '<span></span>'}
  </div>
</div>



  <script src="js/cursor.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Not found (unpublished or removed content)
// ---------------------------------------------------------------------------

export function renderNotFound(ctx: RenderContext): string {
  const name = esc(ctx.data.profile?.full_name ?? 'Jeet Thakur');
  return `<!DOCTYPE html>
<html lang="en"${ctx.preview ? ' data-preview="1"' : ''}>
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>Page not found | ${name}</title>
<meta name="robots" content="noindex, follow"/>
<link href="${FONTS}" rel="stylesheet">
  <link rel="stylesheet" href="css/case-study.css">
</head>
<body>${previewBanner(ctx)}

<nav class="cs-topbar">
  <a href="index.html" class="cs-back-home">← Back to portfolio</a>
  <span class="cs-logo">${name}</span>
</nav>

<div class="cs-standalone-wrap">
  <div class="cs-page-header">
    <h1 class="cs-page-title">This page is not available.</h1>
    <p class="cs-page-short">It may have been moved or taken down. The portfolio has everything that is current.</p>
  </div>
  <div class="cs-nav">
    <a href="index.html" class="cs-nav-btn">← Back to portfolio</a>
    <span></span>
  </div>
</div>

</body>
</html>
`;
}
