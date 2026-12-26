-- Migration 0002: consultation services (additive only)
--
-- Each consultation card is its own publish unit (entity_type 'consultation').
-- Its regional prices are children and are published with it, so revision
-- history and rollback cover prices too. Publishing a snapshot whose prices
-- differ from the live ones requires explicit confirmation (enforced in the API).
--
-- Section copy (eyebrow, heading, subtitle template) lives in
-- page_sections id 'consultation'.

CREATE TABLE consultation_services (
  id                     TEXT PRIMARY KEY,
  slug                   TEXT NOT NULL UNIQUE,      -- stable key, also used for the price element id
  icon                   TEXT,                       -- emoji, e.g. 🎯
  title                  TEXT NOT NULL,
  description            TEXT NOT NULL,
  base_currency          TEXT NOT NULL DEFAULT 'INR' CHECK (length(base_currency) = 3 AND base_currency = upper(base_currency)),
  base_currency_symbol   TEXT NOT NULL DEFAULT '₹',
  base_price             INTEGER NOT NULL CHECK (base_price >= 0),   -- whole currency units, e.g. 500
  base_locale            TEXT NOT NULL DEFAULT 'en-IN',
  duration_label         TEXT NOT NULL,              -- "30 min", "1 hr"
  availability_label     TEXT,                       -- "Weekends only"
  booking_url            TEXT NOT NULL,              -- e.g. https://wa.me/...
  cta_label              TEXT NOT NULL DEFAULT 'Book Call',
  is_visible             INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  sort_order             INTEGER NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished')),
  published_revision_id  TEXT REFERENCES content_revisions (id),
  published_at           TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);
CREATE INDEX idx_consult_order ON consultation_services (sort_order);

-- Market-specific prices shown to visitors from a given country
-- (mirrors the PRICING table in js/main.js). The base price applies elsewhere.
CREATE TABLE consultation_prices (
  service_id       TEXT NOT NULL REFERENCES consultation_services (id) ON DELETE CASCADE,
  country_code     TEXT NOT NULL CHECK (length(country_code) = 2 AND country_code = upper(country_code)),
  currency_code    TEXT NOT NULL CHECK (length(currency_code) = 3 AND currency_code = upper(currency_code)),
  currency_symbol  TEXT NOT NULL,
  amount           INTEGER NOT NULL CHECK (amount >= 0),
  locale           TEXT NOT NULL,
  PRIMARY KEY (service_id, country_code)
);
