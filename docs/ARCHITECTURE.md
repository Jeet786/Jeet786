# Portfolio CMS architecture

Status: Stage 8 (public site integration) complete locally. Nothing has been deployed or published. See [PUBLISHING.md](PUBLISHING.md) and [RENDERING.md](RENDERING.md).

## Goals and constraints

- Manage all portfolio content from `/admin`, with draft, preview and manual publishing.
- The public site keeps its current design, URLs, metadata and search-engine visibility.
- Saving a draft never changes the public site. Only Publish does.
- Hosting stays on the existing Cloudflare Pages project, which builds from `Jeet786/Jeet786`.

## Decisions (approved 2026-12-26)

| Topic | Decision |
|---|---|
| Rendering | Option A: Pages Functions render public HTML at the edge from published snapshots in D1 |
| Contact form | Dual submit: the browser keeps posting to Web3Forms and also posts a copy to `/api/contact`, which stores it in D1 |
| Canonical URLs | Clean URLs (no `.html`) in canonicals, Open Graph, JSON-LD and the sitemap |
| `.html` redirects | Unchanged: Cloudflare's existing 307 behaviour stays |
| Unknown URLs | Unchanged: the homepage is still served for unknown paths |
| `decisionboard-combined__1_.html` | Kept in the repository |
| Education and certifications | Admin module only; no public section until approved |
| Consultation cards | Editable (copy, prices incl. regional prices, currency, booking links, order, visibility); price changes need explicit confirmation at publish |
| In-page case-study panels in index.html | Stay fixed in the templates |

## Components

```
Browser ──► Cloudflare Pages
              ├─ static assets: css/, js/, images/   (served as files, no Function)
              ├─ Functions
              │    ├─ public pages: /, /case-study-*, /decisionboard-combined   → render from D1 (cached)
              │    ├─ /sitemap.xml, /robots.txt                                   → generated from published content
              │    ├─ /api/contact                                               → store enquiry (rate-limited)
              │    ├─ /api/admin/*                                               → Access JWT verified on every call
              │    └─ /admin/preview/*                                           → render drafts (private, no-store)
              └─ /admin  (React + TypeScript SPA, protected by Cloudflare Access)
D1 (SQLite): content, revisions, enquiries, audit log
R2: uploaded media
```

### Public rendering (Option A)

1. A request for a public page reaches a Pages Function.
2. The Function reads `publish_version` from `site_settings` and looks up the edge cache using the URL and that version.
3. On a cache miss it loads the **published snapshots** (never draft rows), renders HTML with templates that reproduce the current markup exactly, stores the result in the cache and returns it.
4. If D1 is unreachable, the Function serves the original static HTML file, so the site cannot go blank.
5. Rendering from the CMS only starts when the owner switches the site to `cms` mode; until then (and after switching back) the static files are served unchanged. See [RENDERING.md](RENDERING.md).

Each publish, unpublish or rollback increments `publish_version`, so the old cached pages stop being used straight away. No rebuild or cache purge is needed.

**Trade-offs**
- Every HTML page view invokes a Function, usually answered from the cache. Free plan: 100,000 requests a day.
- CSS, JS and images bypass Functions (`_routes.json`), so their performance is unchanged.
- Option B (static generation on publish) was rejected: it needs a full Pages rebuild of about 1–2 minutes per publish, Cloudflare API secrets in the build environment, and live changes are delayed.

**Parity test:** before release, every page rendered from the migrated content is compared with the current static file. Any difference beyond the approved canonical-URL change fails the test.

### Publishing model

- **Entity rows hold the draft.** This covers profile, page sections, skills, experience, projects, case studies, education and certifications, together with their child tables and SEO.
- **Publish** writes the full draft (row, children and SEO) to `content_revisions` as an immutable JSON snapshot. It then sets `published_revision_id` and `status = 'published'`, logs the change in `publication_history`, and increments `publish_version`.
- **Unpublish** sets `status = 'unpublished'`. The item leaves public listings and the sitemap; its snapshots stay.
- **Rollback** republishes an earlier publish snapshot as a new publish revision and restores the draft to it completely (row, children, technologies and SEO). The replaced draft is kept as a draft revision first.
- **Draft checkpoints** are written to `content_revisions` with `kind = 'draft'` on save, so edit history can be recovered.
- **`lastmod`** in the sitemap is the publish time of the latest snapshot whose `content_hash` changed.

### Authentication and authorization

- Cloudflare Access protects `/admin*`, `/api/admin/*` and `/admin/preview/*` on `jeetthakur.co.in`, and the same paths on `*.pages.dev`, because preview deployments run the same code.
- Every protected Function verifies the `Cf-Access-Jwt-Assertion` header. It checks the signature against the team's public keys, the issuer, the AUD tag and the expiry, then requires that the email exists in `admin_users` and is active. A hidden URL is never treated as authentication.
- No passwords are stored. Secrets (Access AUD and team domain, the salt used for IP hashing) are Pages environment secrets and are never part of the frontend build.

### Security controls

| Risk | Control |
|---|---|
| SQL injection | D1 prepared statements only; no string-built SQL |
| XSS | Rich HTML fields sanitised server-side against an allowlist on save and on render; admin CSP without `unsafe-inline` scripts |
| CSRF | State-changing admin calls require `Content-Type: application/json`, a custom header and a same-origin `Origin` |
| Abuse of `/api/contact` | Rate limit per hashed IP, honeypot field, size limits |
| Uploads | Allowlisted MIME type plus magic-byte check; JPG, PNG, WebP, AVIF, GIF and PDF only; 5 MB limit; no SVG or executables; random R2 keys |
| Data exposure | Enquiries and drafts only via authenticated admin APIs; admin responses `Cache-Control: no-store` |
| Errors | Generic messages to clients; details only in logs |
| Audit | Every write, publish and upload recorded in `audit_log` |

## Repository layout

```
/                       existing static site (unchanged; fallback and template source)
/admin-app/             React + TypeScript admin (Vite) → built to dist/admin
/functions/             Pages Functions (TypeScript)
/migrations/            D1 SQL migrations (additive only)
/scripts/               seed extraction, schema checks, parity test
/docs/                  architecture, database, deployment, backup and rollback
wrangler.toml           bindings: DB (D1), MEDIA (R2)
```

The Pages build output becomes `dist/`, which holds the static site plus `admin/`. The build settings in the Cloudflare dashboard change at deployment time; see `docs/DEPLOYMENT.md`, written in Stage 11.

## Stages

1. Audit ✅
2. Plan ✅
3. D1 schema and migrations ✅
4. Authentication and protected API ✅ (118/118 local security tests; see docs/ACCESS_SETUP.md)
5. Admin dashboard ✅
6. Content migration (seed generated from the current HTML) ✅
7. Draft, preview and publishing workflow ✅
8. Public website integration ✅ (renderer, CMS pricing, media delivery, sitemap.xml and robots.txt; see docs/RENDERING.md)
9. SEO management review
10. Security, functionality and responsive testing
11. Documentation and deployment guide
