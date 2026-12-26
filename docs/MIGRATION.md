# Content migration (Stage 6)

The approved static site (the 23 files on `main`, commit `6762b72`) is the source of truth. The migration turns it into **draft** records in D1. Nothing is published, and the public site keeps serving the static files until Stage 8.

## Files

| File | What it is |
|---|---|
| `scripts/seed-consultation.mjs` → `seeds/0002_consultation.sql` | Consultation cards, the consultation section and the 49 regional prices from `js/main.js`. |
| `scripts/migrate-content.mjs` → `seeds/0003_content.sql` | Everything else. |
| `seeds/0003_content.extract.json` | The extracted documents in the API's own shape; the verification compares the database against it. |
| `seeds/0003_content.unmapped.json` | Everything that stays in the page templates or does not fit the schema, with the reason. |
| `scripts/test-stage6.mjs` | Verification (`npm run test:migration`). |

`migrate-content.mjs` parses the pages with Chrome's own HTML parser, with JavaScript disabled and no network. Case-study bodies are byte-exact slices of the source files.

## Safety properties

- **Idempotent.** Every row has a stable id (`proj-geardrift`, `cs-04`, `exp-dda`, …). Every statement is `INSERT … ON CONFLICT DO NOTHING` and is skipped once the `migration.content.v1` marker exists. Rerunning adds nothing and never overwrites an edit made in the dashboard (tested). Unlike `INSERT OR IGNORE`, an invalid row still fails loudly.
- **Drafts only.** It creates no publish revisions and no publication history.
- **Originals recoverable from D1.** Each source file (13 pages and `js/main.js`) is stored gzip+base64 under `site_settings` key `migration.source.<file>`, with its SHA-256. The files also stay in the repository.

## Applying it

Local:

```
npm run db:migrate:local
npm run db:seed:local
```

Production happens at deployment, after approval (see the deployment guide in Stage 11).

## Reconciliation (as verified)

| Content | Records |
|---|---|
| Profile and hero | 1 (with hero image, hidden SEO summary, contact text, footer) |
| About cards | 4 |
| Social links | 2 (LinkedIn, WhatsApp) |
| Homepage sections | 7 (about, work, products, experience, consultation, contact, skills) |
| Skill groups / skills | 5 / 47 |
| Experience roles / groups / bullet points / tags | 2 / 3 / 10 / 16 |
| Projects / labelled rows / tags | 6 / 12 / 28 |
| Case studies (10 and the Decisionboard story) / tags | 11 / 45 |
| Consultation cards / regional prices | 2 / 98 (49 countries × 2) |
| Media (existing site images, served from their current paths) | 5 |
| SEO records (one JSON-LD block each) | 12 |
| Technologies (shared tag list) | 48 |

## Intentional differences

- **Clean URLs.** Case-study JSON-LD URLs use the clean URL (`/case-study-04-master-decision-board`), as approved. Canonical URLs are left empty, which means "the clean URL"; they take effect only when published.
- **Whitespace.** Leading and trailing whitespace of each case-study body is trimmed by the validator.
- **Decisionboard HTML comments.** Twelve comments in the Decisionboard page body are not stored; the sanitiser strips comments on every save.
- **JSON-LD formatting.** JSON-LD is stored minified. The content is identical.
- **Image types.** Four `.png` files are JPEGs and are recorded as `image/jpeg`. The files and their URLs are unchanged.

See `seeds/0003_content.unmapped.json` for the full list of template-owned content.
