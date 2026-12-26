import type { Schema } from './validate';

/**
 * Declarative definitions of every editable content type.
 * Table and column names here are the ONLY identifiers ever interpolated into
 * SQL; all values are bound parameters.
 */

export interface ChildDef {
  key: string;                 // property name in the document
  table: string;
  parentFk: string | null;     // null: the whole table belongs to the unit (e.g. about_cards)
  hasId: boolean;              // table has its own id column
  schema: Schema;
  maxItems: number;
  uniqueBy?: string;           // field that must be unique within the list
  refs?: Record<string, 'media'>;
  child?: ChildDef;            // one level of nesting (sections → items, categories → skills)
}

export interface TechDef {
  joinTable: string;
  parentFk: string;
  flags: boolean;              // case studies: show_on_card / show_on_page
  maxItems: number;
}

export interface Resource {
  type: string;                // URL segment
  entityType: string;          // content_revisions.entity_type
  table: string;
  singletonIds?: string[];     // fixed ids (profile, sections); create is disabled
  excludeIds?: string[];       // ids in the table owned by another resource
  schema: Schema;
  labelColumn: string;
  listColumns: string[];
  searchColumns: string[];
  orderBy: string;
  softDelete: boolean;
  children: ChildDef[];
  technologies?: TechDef;
  seoOwner?: 'home' | 'case_study';
  refs?: Record<string, 'media' | 'case_studies'>;
}

const html = (profile: 'heading' | 'inline' | 'rich', max: number, required = false) => ({ type: 'html' as const, profile, max, required });
const str = (max: number, required = false) => ({ type: 'string' as const, max, required });
const text = (max: number, required = false) => ({ type: 'text' as const, max, required });
const order = { type: 'int' as const, min: 0, max: 100000, default: 0 };

export const SEO_SCHEMA: Schema = {
  seo_title: str(200),
  meta_description: text(500),
  meta_keywords: str(500),
  canonical_url: { type: 'url', absolute: true },
  og_type: { type: 'enum', values: ['website', 'article', 'profile'] },
  og_title: str(200),
  og_description: text(500),
  og_image_media_id: { type: 'id' },
  og_image_alt: str(300),
  twitter_card: { type: 'enum', values: ['summary', 'summary_large_image'] },
  twitter_title: str(200),
  twitter_description: text(500),
  robots_index: { type: 'bool', default: 1 },
  robots_follow: { type: 'bool', default: 1 },
  jsonld_json: { type: 'json', max: 20000, kind: 'object' },
};

const SECTION_SCHEMA: Schema = {
  eyebrow: str(120),
  heading_html: html('heading', 300),
  lead: text(1000),
  extra_json: { type: 'json', max: 8000, kind: 'object' },
  is_visible: { type: 'bool', default: 1 },
};

export const RESOURCES: Record<string, Resource> = {
  profile: {
    type: 'profile', entityType: 'profile', table: 'profile', singletonIds: ['profile'],
    schema: {
      full_name: str(100, true),
      professional_title: str(120, true),
      location: str(120),
      hero_badge: str(200),
      hero_headline_html: html('heading', 500, true),
      hero_intro: text(1000, true),
      hero_cta_label: str(60),
      hero_cta_href: { type: 'url' },
      hero_scroll_hint: str(120),
      seo_summary: text(2000),
      hero_image_media_id: { type: 'id' },
      hero_image_alt: str(200),
      about_lead: text(1000),
      contact_email: { type: 'email' },
      whatsapp_number: { type: 'string', max: 20, pattern: /^\+?[0-9 ]{8,20}$/, patternMsg: 'Digits with optional leading +.' },
      contact_heading_html: html('heading', 300),
      contact_paragraphs: { type: 'stringArray', maxItems: 6, itemMax: 1000 },
      contact_response_note: str(200),
      footer_text: str(200),
    },
    labelColumn: 'full_name', listColumns: ['full_name', 'professional_title'], searchColumns: ['full_name'],
    orderBy: 'id', softDelete: false,
    children: [
      { key: 'about_cards', table: 'about_cards', parentFk: null, hasId: true, maxItems: 12,
        schema: { question: str(200, true), answer: text(2000, true) } },
      { key: 'social_links', table: 'social_links', parentFk: null, hasId: true, maxItems: 12,
        schema: {
          platform: { type: 'enum', values: ['linkedin', 'whatsapp', 'github', 'x', 'instagram', 'youtube', 'email', 'website', 'other'], required: true },
          label: str(60, true),
          url: { type: 'url', required: true },
          show_in_footer: { type: 'bool', default: 1 },
        } },
    ],
    seoOwner: 'home',
    refs: { hero_image_media_id: 'media' },
  },

  sections: {
    type: 'sections', entityType: 'section', table: 'page_sections',
    singletonIds: ['about', 'work', 'products', 'experience', 'consultation', 'contact', 'education'],
    excludeIds: ['skills'],
    schema: SECTION_SCHEMA,
    labelColumn: 'id', listColumns: ['eyebrow', 'is_visible'], searchColumns: ['id', 'eyebrow'],
    orderBy: 'id', softDelete: false, children: [],
  },

  skills: {
    type: 'skills', entityType: 'skills', table: 'page_sections', singletonIds: ['skills'],
    schema: SECTION_SCHEMA,
    labelColumn: 'id', listColumns: ['eyebrow'], searchColumns: ['id'],
    orderBy: 'id', softDelete: false,
    children: [
      { key: 'categories', table: 'skill_categories', parentFk: null, hasId: true, maxItems: 30, uniqueBy: 'name',
        schema: { name: str(120, true) },
        child: { key: 'skills', table: 'skills', parentFk: 'category_id', hasId: true, maxItems: 60, uniqueBy: 'name',
          schema: { name: str(80, true) } } },
    ],
  },

  experience: {
    type: 'experience', entityType: 'experience', table: 'experience',
    schema: {
      company: str(160, true),
      role_title: str(160, true),
      location: str(120),
      start_date: { type: 'date', required: true },
      end_date: { type: 'date' },
      is_current: { type: 'bool' },
      period_label: str(60),
      badge_label: str(40),
      sort_order: order,
    },
    labelColumn: 'company', listColumns: ['company', 'role_title', 'start_date', 'end_date', 'sort_order'],
    searchColumns: ['company', 'role_title'], orderBy: 'sort_order, start_date DESC', softDelete: true,
    children: [
      { key: 'sections', table: 'experience_sections', parentFk: 'experience_id', hasId: true, maxItems: 10,
        schema: { heading: str(200) },
        child: { key: 'items', table: 'experience_items', parentFk: 'section_id', hasId: true, maxItems: 40,
          schema: { kind: { type: 'enum', values: ['responsibility', 'achievement'], required: true }, text: text(1000, true) } } },
    ],
    technologies: { joinTable: 'experience_technologies', parentFk: 'experience_id', flags: false, maxItems: 40 },
  },

  projects: {
    type: 'projects', entityType: 'project', table: 'projects',
    schema: {
      slug: { type: 'slug', required: true },
      name: str(120, true),
      project_group: { type: 'enum', values: ['employment', 'freelance'], required: true },
      category_label: str(160, true),
      badge_label: str(40),
      badge_style: { type: 'enum', values: ['default', 'blue'], required: true },
      description: text(3000, true),
      layout: { type: 'enum', values: ['half', 'wide'], required: true },
      accent: { type: 'enum', values: ['none', 'blue'], required: true },
      cta_label: str(60),
      cta_url: { type: 'url' },
      case_study_id: { type: 'id' },
      thumbnail_media_id: { type: 'id' },
      is_featured: { type: 'bool' },
      sort_order: order,
    },
    labelColumn: 'name', listColumns: ['name', 'slug', 'project_group', 'is_featured', 'sort_order'],
    searchColumns: ['name', 'slug', 'category_label'], orderBy: 'sort_order, name', softDelete: true,
    children: [
      { key: 'highlights', table: 'project_highlights', parentFk: 'project_id', hasId: true, maxItems: 10,
        schema: { label: str(40, true), body_html: html('inline', 2000, true), style: { type: 'enum', values: ['default', 'blue'], required: true } } },
      { key: 'gallery', table: 'project_gallery', parentFk: 'project_id', hasId: false, maxItems: 30, uniqueBy: 'media_id',
        schema: { media_id: { type: 'id', required: true }, caption: str(300) }, refs: { media_id: 'media' } },
    ],
    technologies: { joinTable: 'project_technologies', parentFk: 'project_id', flags: false, maxItems: 30 },
    refs: { case_study_id: 'case_studies', thumbnail_media_id: 'media' },
  },

  'case-studies': {
    type: 'case-studies', entityType: 'case_study', table: 'case_studies',
    schema: {
      slug: { type: 'slug', required: true },
      number_label: str(10),
      title: str(200, true),
      summary: text(1000),
      card_overview: text(1000),
      card_cta_label: str(120),
      body_html: html('rich', 300000, true),
      layout: { type: 'enum', values: ['standard', 'standalone'], required: true },
      stylesheet: { type: 'enum', values: ['css/case-study.css', 'css/decisionboard.css', 'none'], required: true },
      extra_css: { type: 'css', max: 100000 },
      show_in_work_grid: { type: 'bool', default: 1 },
      hero_media_id: { type: 'id' },
      sort_order: order,
    },
    labelColumn: 'title', listColumns: ['title', 'slug', 'number_label', 'show_in_work_grid', 'sort_order'],
    searchColumns: ['title', 'slug', 'summary'], orderBy: 'sort_order, title', softDelete: true,
    children: [
      { key: 'media', table: 'case_study_media', parentFk: 'case_study_id', hasId: false, maxItems: 50, uniqueBy: 'media_id',
        schema: { media_id: { type: 'id', required: true } }, refs: { media_id: 'media' } },
    ],
    technologies: { joinTable: 'case_study_technologies', parentFk: 'case_study_id', flags: true, maxItems: 30 },
    seoOwner: 'case_study',
    refs: { hero_media_id: 'media' },
  },

  consultation: {
    type: 'consultation', entityType: 'consultation', table: 'consultation_services',
    schema: {
      slug: { type: 'slug', required: true },
      icon: str(16),
      title: str(160, true),
      description: text(2000, true),
      base_currency: { type: 'string', max: 3, required: true, pattern: /^[A-Z]{3}$/, patternMsg: 'Three-letter currency code, e.g. INR.' },
      base_currency_symbol: str(8, true),
      base_price: { type: 'int', min: 0, max: 100000000, required: true },
      base_locale: { type: 'string', max: 12, required: true, pattern: /^[a-z]{2,3}(-[A-Z]{2})?$/, patternMsg: 'Locale such as en-IN.' },
      duration_label: str(40, true),
      availability_label: str(80),
      booking_url: { type: 'url', required: true, absolute: true },
      cta_label: str(40, true),
      is_visible: { type: 'bool', default: 1 },
      sort_order: order,
    },
    labelColumn: 'title', listColumns: ['title', 'base_currency', 'base_price', 'duration_label', 'is_visible', 'sort_order'],
    searchColumns: ['title', 'slug'], orderBy: 'sort_order, title', softDelete: true,
    children: [
      { key: 'prices', table: 'consultation_prices', parentFk: 'service_id', hasId: false, maxItems: 250, uniqueBy: 'country_code',
        schema: {
          country_code: { type: 'string', max: 2, required: true, pattern: /^[A-Z]{2}$/, patternMsg: 'Two-letter country code.' },
          currency_code: { type: 'string', max: 3, required: true, pattern: /^[A-Z]{3}$/, patternMsg: 'Three-letter currency code.' },
          currency_symbol: str(8, true),
          amount: { type: 'int', min: 0, max: 100000000, required: true },
          locale: { type: 'string', max: 12, required: true, pattern: /^[a-z]{2,3}(-[A-Z]{2})?$/, patternMsg: 'Locale such as en-US.' },
        } },
    ],
  },

  education: {
    type: 'education', entityType: 'education', table: 'education',
    schema: {
      degree: str(200, true),
      field_of_study: str(200),
      institution: str(200, true),
      location: str(120),
      start_date: { type: 'date' },
      graduation_date: { type: 'date' },
      description: text(2000),
      sort_order: order,
    },
    labelColumn: 'degree', listColumns: ['degree', 'institution', 'graduation_date', 'sort_order'],
    searchColumns: ['degree', 'institution'], orderBy: 'sort_order, graduation_date DESC', softDelete: true, children: [],
  },

  certifications: {
    type: 'certifications', entityType: 'certification', table: 'certifications',
    schema: {
      name: str(200, true),
      issuer: str(200, true),
      issue_date: { type: 'date' },
      expiry_date: { type: 'date' },
      credential_id: str(120),
      credential_url: { type: 'url', absolute: true },
      sort_order: order,
    },
    labelColumn: 'name', listColumns: ['name', 'issuer', 'issue_date', 'sort_order'],
    searchColumns: ['name', 'issuer'], orderBy: 'sort_order, issue_date DESC', softDelete: true, children: [],
  },
};

export function getResource(type: string): Resource | undefined {
  return Object.prototype.hasOwnProperty.call(RESOURCES, type) ? RESOURCES[type] : undefined;
}
