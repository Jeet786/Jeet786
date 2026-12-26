-- Migration 0001: initial CMS schema for jeetthakur.co.in
-- Additive only. Applied with: wrangler d1 migrations apply <db> [--local|--remote]
--
-- Publishing model
--   * Every editable entity row holds the DRAFT state (plus child tables).
--   * Publishing copies the full draft (row + children + SEO) into an immutable
--     JSON snapshot in content_revisions and points published_revision_id at it.
--   * The public site renders ONLY from published snapshots, so saving a draft
--     can never change the live site.
--   * Rollback = point published_revision_id at an older publish snapshot
--     (recorded in publication_history). Nothing is ever overwritten.
--
-- status:
--   draft        never published
--   published    live (draft may contain newer, unpublished edits)
--   unpublished  was live, removed from the public site; snapshots kept
--
-- IDs are TEXT (app-generated ULIDs; seed rows use readable ids).
-- Timestamps are ISO-8601 UTC TEXT.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Access control and audit
-- ---------------------------------------------------------------------------

-- Emails allowed into the admin. Identity itself comes from Cloudflare Access;
-- no passwords are stored anywhere.
CREATE TABLE admin_users (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name   TEXT,
  role           TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'editor')),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_login_at  TEXT
);

CREATE TABLE audit_log (
  id           TEXT PRIMARY KEY,
  actor_email  TEXT NOT NULL,
  action       TEXT NOT NULL,              -- e.g. create, update, publish, unpublish, rollback, delete, upload, login
  entity_type  TEXT,
  entity_id    TEXT,
  details_json TEXT,                       -- small JSON payload, never secrets
  ip_hash      TEXT,                       -- salted hash, not the raw IP
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_audit_created ON audit_log (created_at DESC);
CREATE INDEX idx_audit_entity  ON audit_log (entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- Revisions and publishing
-- ---------------------------------------------------------------------------

CREATE TABLE content_revisions (
  id               TEXT PRIMARY KEY,
  entity_type      TEXT NOT NULL,          -- profile | section | skills | experience | project | case_study | education | certification | site
  entity_id        TEXT NOT NULL,
  revision_number  INTEGER NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('draft', 'publish')),
  snapshot_json    TEXT NOT NULL,          -- full entity incl. children and SEO
  content_hash     TEXT NOT NULL,          -- sha-256 of snapshot_json; lastmod only moves when this changes
  note             TEXT,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (entity_type, entity_id, revision_number)
);
CREATE INDEX idx_rev_entity ON content_revisions (entity_type, entity_id, created_at DESC);

CREATE TABLE publication_history (
  id                    TEXT PRIMARY KEY,
  entity_type           TEXT NOT NULL,
  entity_id             TEXT NOT NULL,
  action                TEXT NOT NULL CHECK (action IN ('publish', 'unpublish', 'rollback')),
  revision_id           TEXT REFERENCES content_revisions (id),
  previous_revision_id  TEXT REFERENCES content_revisions (id),
  actor_email           TEXT NOT NULL,
  note                  TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_pub_entity  ON publication_history (entity_type, entity_id, created_at DESC);
CREATE INDEX idx_pub_created ON publication_history (created_at DESC);

-- Key/value settings. 'publish_version' is bumped on every publish/unpublish/
-- rollback and is part of the edge-cache key, so the cache refreshes at once.
CREATE TABLE site_settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- Media (files live in R2; existing static images are registered via legacy_path)
-- ---------------------------------------------------------------------------

CREATE TABLE media (
  id                 TEXT PRIMARY KEY,
  r2_key             TEXT UNIQUE,          -- NULL for files still served from the static site
  legacy_path        TEXT UNIQUE,          -- e.g. images/hero-photo.png
  original_filename  TEXT NOT NULL,
  mime_type          TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'application/pdf')),
  kind               TEXT NOT NULL CHECK (kind IN ('image', 'document')),
  size_bytes         INTEGER NOT NULL CHECK (size_bytes > 0),
  width              INTEGER,
  height             INTEGER,
  sha256             TEXT NOT NULL,
  alt_text           TEXT NOT NULL DEFAULT '',
  description        TEXT,
  created_by         TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at         TEXT,
  CHECK (r2_key IS NOT NULL OR legacy_path IS NOT NULL)
);
CREATE INDEX idx_media_created ON media (created_at DESC);

-- ---------------------------------------------------------------------------
-- Shared lookups
-- ---------------------------------------------------------------------------

CREATE TABLE technologies (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE COLLATE NOCASE
);

-- SEO for any publishable page owner. Part of the owner's draft; published with it.
CREATE TABLE seo_metadata (
  id                   TEXT PRIMARY KEY,
  owner_type           TEXT NOT NULL CHECK (owner_type IN ('home', 'case_study', 'project')),
  owner_id             TEXT NOT NULL,
  seo_title            TEXT,
  meta_description     TEXT,
  meta_keywords        TEXT,
  canonical_url        TEXT,              -- NULL = derived clean URL
  og_type              TEXT,
  og_title             TEXT,
  og_description       TEXT,
  og_image_media_id    TEXT REFERENCES media (id),
  og_image_alt         TEXT,
  twitter_card         TEXT CHECK (twitter_card IN ('summary', 'summary_large_image')),
  twitter_title        TEXT,
  twitter_description  TEXT,
  robots_index         INTEGER NOT NULL DEFAULT 1 CHECK (robots_index IN (0, 1)),
  robots_follow        INTEGER NOT NULL DEFAULT 1 CHECK (robots_follow IN (0, 1)),
  jsonld_json          TEXT,              -- the ONE JSON-LD block for this page (validated JSON)
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (owner_type, owner_id)
);

-- ---------------------------------------------------------------------------
-- Profile (single row) and homepage section copy
-- ---------------------------------------------------------------------------

CREATE TABLE profile (
  id                     TEXT PRIMARY KEY CHECK (id = 'profile'),
  full_name              TEXT NOT NULL,
  professional_title     TEXT NOT NULL,
  location               TEXT,
  hero_badge             TEXT,            -- "Marketing & Product Analyst · Ghaziabad, India"
  hero_headline_html     TEXT NOT NULL,   -- sanitised; allows <br> and <span class="dm|hac">
  hero_intro             TEXT NOT NULL,   -- .hsub
  hero_cta_label         TEXT,
  hero_cta_href          TEXT,
  hero_scroll_hint       TEXT,
  seo_summary            TEXT,            -- visually hidden summary paragraph in the hero
  hero_image_media_id    TEXT REFERENCES media (id),
  hero_image_alt         TEXT,
  about_lead             TEXT,            -- About .sd paragraph
  contact_email          TEXT,
  whatsapp_number        TEXT,
  contact_heading_html   TEXT,
  contact_paragraphs     TEXT,            -- JSON array of strings
  contact_response_note  TEXT,
  footer_text            TEXT,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- The four "click to reveal" About cards. Published as part of the profile.
CREATE TABLE about_cards (
  id          TEXT PRIMARY KEY,
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- LinkedIn, WhatsApp, etc. Published as part of the profile.
CREATE TABLE social_links (
  id          TEXT PRIMARY KEY,
  platform    TEXT NOT NULL,             -- linkedin | whatsapp | github | x | other
  label       TEXT NOT NULL,
  url         TEXT NOT NULL,
  show_in_footer INTEGER NOT NULL DEFAULT 1 CHECK (show_in_footer IN (0, 1)),
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- Eyebrow / heading / lead copy for each homepage section (work, products,
-- experience, consultation, ...). Each section is its own publish unit.
CREATE TABLE page_sections (
  id                     TEXT PRIMARY KEY,   -- work | products | experience | consultation | education | skills | contact
  eyebrow                TEXT,
  heading_html           TEXT,               -- sanitised; allows <br> and <em>
  lead                   TEXT,
  extra_json             TEXT,               -- section-specific extras (e.g. bridge text, divider labels)
  is_visible             INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- Skills (published as one unit: entity_type 'skills', entity_id 'skills')
-- ---------------------------------------------------------------------------

CREATE TABLE skill_categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE skills (
  id           TEXT PRIMARY KEY,
  category_id  TEXT NOT NULL REFERENCES skill_categories (id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (category_id, name)
);
CREATE INDEX idx_skills_cat ON skills (category_id, sort_order);

-- ---------------------------------------------------------------------------
-- Experience
-- ---------------------------------------------------------------------------

CREATE TABLE experience (
  id                     TEXT PRIMARY KEY,
  company                TEXT NOT NULL,
  role_title             TEXT NOT NULL,     -- historical title for that position; never auto-updated
  location               TEXT,
  start_date             TEXT NOT NULL,     -- YYYY or YYYY-MM
  end_date               TEXT,              -- NULL when current
  is_current             INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1)),
  period_label           TEXT,              -- display override, e.g. "2023 to Present"
  badge_label            TEXT,              -- e.g. "Current"
  sort_order             INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);

-- Optional sub-headings inside a role ("Analytics, Reporting & Business Insights").
CREATE TABLE experience_sections (
  id             TEXT PRIMARY KEY,
  experience_id  TEXT NOT NULL REFERENCES experience (id) ON DELETE CASCADE,
  heading        TEXT,                      -- NULL = plain list without a heading
  sort_order     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE experience_items (
  id          TEXT PRIMARY KEY,
  section_id  TEXT NOT NULL REFERENCES experience_sections (id) ON DELETE CASCADE,
  kind        TEXT NOT NULL DEFAULT 'responsibility' CHECK (kind IN ('responsibility', 'achievement')),
  text        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE experience_technologies (
  experience_id  TEXT NOT NULL REFERENCES experience (id) ON DELETE CASCADE,
  technology_id  TEXT NOT NULL REFERENCES technologies (id),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (experience_id, technology_id)
);

-- ---------------------------------------------------------------------------
-- Projects (Products Worked On + Freelance Client Builds)
-- ---------------------------------------------------------------------------

CREATE TABLE projects (
  id                     TEXT PRIMARY KEY,
  slug                   TEXT NOT NULL UNIQUE,
  name                   TEXT NOT NULL,
  project_group          TEXT NOT NULL CHECK (project_group IN ('employment', 'freelance')),
  category_label         TEXT NOT NULL,     -- card eyebrow, e.g. "Freelance Client · Full Build"
  badge_label            TEXT,              -- "Live", "3 Versions", "Contributor"
  badge_style            TEXT NOT NULL DEFAULT 'default' CHECK (badge_style IN ('default', 'blue')),
  description            TEXT NOT NULL,
  layout                 TEXT NOT NULL DEFAULT 'half' CHECK (layout IN ('half', 'wide')),
  accent                 TEXT NOT NULL DEFAULT 'none' CHECK (accent IN ('none', 'blue')),
  cta_label              TEXT,
  cta_url                TEXT,              -- external URL or internal path
  case_study_id          TEXT REFERENCES case_studies (id),
  thumbnail_media_id     TEXT REFERENCES media (id),
  is_featured            INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  sort_order             INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);

-- Labelled rows on a card: Journey / Impact / Scope / Outcome / Modules / Payments / Capabilities.
-- Covers the brief's "responsibilities" and "outcomes".
CREATE TABLE project_highlights (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  label       TEXT NOT NULL,
  body_html   TEXT NOT NULL,                -- sanitised; allows <strong>, <em>
  style       TEXT NOT NULL DEFAULT 'default' CHECK (style IN ('default', 'blue')),
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE project_technologies (
  project_id     TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  technology_id  TEXT NOT NULL REFERENCES technologies (id),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, technology_id)
);

CREATE TABLE project_gallery (
  project_id  TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  media_id    TEXT NOT NULL REFERENCES media (id),
  caption     TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, media_id)
);

-- ---------------------------------------------------------------------------
-- Case studies (incl. the standalone Decisionboard story page)
-- ---------------------------------------------------------------------------

CREATE TABLE case_studies (
  id                     TEXT PRIMARY KEY,
  slug                   TEXT NOT NULL UNIQUE,   -- URL path without .html, e.g. case-study-04-master-decision-board
  number_label           TEXT,                   -- "04"
  title                  TEXT NOT NULL,
  summary                TEXT,                   -- .cs-page-short
  card_overview          TEXT,                   -- flip-card back text on the homepage
  card_cta_label         TEXT,                   -- flip-card link text
  body_html              TEXT NOT NULL,          -- sanitised page body (diagrams, previews, steps, takeaways)
  layout                 TEXT NOT NULL DEFAULT 'standard' CHECK (layout IN ('standard', 'standalone')),
  stylesheet             TEXT NOT NULL DEFAULT 'css/case-study.css',
  extra_css              TEXT,                   -- page-specific CSS (case study 03)
  show_in_work_grid      INTEGER NOT NULL DEFAULT 1 CHECK (show_in_work_grid IN (0, 1)),
  hero_media_id          TEXT REFERENCES media (id),
  sort_order             INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);
CREATE INDEX idx_cs_order ON case_studies (sort_order);

-- show_on_card: homepage flip-card tags; show_on_page: chips on the case-study page.
CREATE TABLE case_study_technologies (
  case_study_id  TEXT NOT NULL REFERENCES case_studies (id) ON DELETE CASCADE,
  technology_id  TEXT NOT NULL REFERENCES technologies (id),
  show_on_card   INTEGER NOT NULL DEFAULT 1 CHECK (show_on_card IN (0, 1)),
  show_on_page   INTEGER NOT NULL DEFAULT 1 CHECK (show_on_page IN (0, 1)),
  card_order     INTEGER NOT NULL DEFAULT 0,
  page_order     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (case_study_id, technology_id)
);

CREATE TABLE case_study_media (
  case_study_id  TEXT NOT NULL REFERENCES case_studies (id) ON DELETE CASCADE,
  media_id       TEXT NOT NULL REFERENCES media (id),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (case_study_id, media_id)
);

-- ---------------------------------------------------------------------------
-- Education and certifications (admin only until a public section is approved)
-- ---------------------------------------------------------------------------

CREATE TABLE education (
  id                     TEXT PRIMARY KEY,
  degree                 TEXT NOT NULL,
  field_of_study         TEXT,
  institution            TEXT NOT NULL,
  location               TEXT,
  start_date             TEXT,
  graduation_date        TEXT,
  description            TEXT,
  sort_order             INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);

CREATE TABLE certifications (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  issuer                 TEXT NOT NULL,
  issue_date             TEXT,
  expiry_date            TEXT,
  credential_id          TEXT,
  credential_url         TEXT,
  sort_order             INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);

-- ---------------------------------------------------------------------------
-- Contact enquiries (private; never exposed through public APIs)
-- ---------------------------------------------------------------------------

CREATE TABLE enquiries (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  subject      TEXT,
  message      TEXT NOT NULL,
  source_path  TEXT,
  ip_hash      TEXT,
  user_agent   TEXT,
  status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'archived')),
  is_spam      INTEGER NOT NULL DEFAULT 0 CHECK (is_spam IN (0, 1)),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at      TEXT,
  archived_at  TEXT
);
CREATE INDEX idx_enq_status ON enquiries (status, created_at DESC);

-- Fixed-window counters for rate limiting public endpoints (/api/contact).
CREATE TABLE rate_limits (
  bucket        TEXT PRIMARY KEY,         -- e.g. contact:<ip_hash>:<window>
  count         INTEGER NOT NULL DEFAULT 0,
  window_start  TEXT NOT NULL
);
