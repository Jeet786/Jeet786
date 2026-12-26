# Database (Cloudflare D1)

Source of truth: [`migrations/`](../migrations). Validate locally with `node scripts/check-schema.mjs`.

## Tables

| Group | Table | Purpose |
|---|---|---|
| Access | `admin_users` | Emails allowed into the admin (identity comes from Cloudflare Access) |
| | `audit_log` | Every write, publish, upload and sign-in |
| Publishing | `content_revisions` | Immutable JSON snapshots (`draft` checkpoints and `publish` versions) |
| | `publication_history` | Publish, unpublish and rollback events |
| | `site_settings` | Key/value settings, including `publish_version` |
| Media | `media` | Files in R2, or existing static images (`legacy_path`) |
| Lookups | `technologies` | Shared tag names (case-insensitive unique) |
| | `seo_metadata` | SEO and the single JSON-LD block per page owner |
| Profile | `profile` | Single row: name, title, hero, contact copy, footer |
| | `about_cards` | The four "click to reveal" cards |
| | `social_links` | LinkedIn, WhatsApp, etc. |
| | `page_sections` | Eyebrow, heading and lead for each homepage section |
| Skills | `skill_categories`, `skills` | Ordered categories and pills |
| Experience | `experience`, `experience_sections`, `experience_items`, `experience_technologies` | Roles, sub-headings, bullet points, tags |
| Projects | `projects`, `project_highlights`, `project_technologies`, `project_gallery` | Product and freelance cards |
| Case studies | `case_studies`, `case_study_technologies`, `case_study_media` | The 10 case studies and the Decisionboard story page |
| Education | `education`, `certifications` | Admin only until a public section is approved |
| Consultation | `consultation_services`, `consultation_prices` | Consultation cards and their regional prices |
| Enquiries | `enquiries`, `rate_limits` | Private contact inbox and rate limiting |

## Publish units

| entity_type | entity_id | Includes |
|---|---|---|
| `profile` | `profile` | profile row, about_cards, social_links, home SEO |
| `section` | section id | one `page_sections` row |
| `skills` | `skills` | all categories and skills |
| `experience` | row id | row, sections, items, technologies |
| `project` | row id | row, highlights, technologies, gallery |
| `case_study` | row id | row, technologies, media, SEO |
| `consultation` | row id | row and regional prices |
| `education` / `certification` | row id | the row |

## Conventions

- `status` ∈ `draft`, `published`, `unpublished`. Public queries read only `published_revision_id` snapshots of rows with `status = 'published'` and `deleted_at IS NULL`.
- Deletion of content is soft (`deleted_at`), so revisions stay valid. Enquiries are hard-deleted after confirmation.
- Historical job titles live in `experience.role_title` and are never changed automatically.
- Migrations only add. Never edit an applied migration; add a new numbered file.
