# Admin dashboard (Stage 5)

React 19 + TypeScript single-page app in `admin-app/`, built by Vite into `dist/admin/` and served at `/admin` only after Cloudflare Access sign-in (`functions/admin/_middleware.ts`). It has no backend logic of its own: every rule (validation, sanitising, concurrency, noindex guard, audit log, rate limits) lives in the protected API, and the dashboard renders its forms from `GET /api/admin/schema`.

## Modules

| Module | API | Notes |
|---|---|---|
| Overview | `/api/admin/overview` | Content counts, drafts, unpublished changes, recent edits and enquiries. No visitor metrics. |
| Profile | `content/profile/profile` | Hero, About cards, social links, homepage SEO (noindex needs the typed phrase `NOINDEX HOMEPAGE`). |
| Homepage sections | `content/sections/*` | Eyebrow / heading / intro copy for each section. |
| Skills | `content/skills/skills` | Skill groups and skills, reorderable. |
| Experience, Projects, Case studies, Education, Certifications | `content/<type>` | List (search, status filter, sorting, paging) and editor. |
| Consultation | `content/consultation` | Card copy, base price and the 49 regional prices. |
| Media library | `/api/admin/media` | Upload (JPG, PNG, WebP, AVIF, GIF, PDF; 5 MB; type checked by file signature), alt text, usage, replace (live files need confirmation), delete (blocked while used). |
| SEO | schema + content lists | Titles, descriptions and indexing for the homepage and every case study. |
| Enquiries | `/api/admin/enquiries` | New / read / archived / spam, message shown as plain text, delete needs typed `DELETE`. |

## Rules the dashboard follows

- **Save only saves a draft.** Nothing on the public site changes. Publishing arrives in Stage 7.
- Every save sends `expected_updated_at`; a stale save shows a conflict banner and never overwrites.
- Leaving an editor with unsaved changes asks first.
- An expired sign-in shows "Session expired" instead of data.
- The CSP allows only same-origin scripts (`script-src 'self'`; there are no inline scripts).

## Tests

`npm run test:admin` (`scripts/test-stage5.mjs`) builds the app, starts the local Workers runtime with local D1 and R2, and drives every module in headless Chrome at 1440 px and 390 px, plus API-level media security tests. `npm run test:security` reruns the Stage 4 suite.
