# Public site rendering (Stage 8)

The public site can be served in two ways. The owner chooses in **Admin → Public site**.

| Mode | What visitors get | When |
|---|---|---|
| `static` (default) | The original HTML files, byte for byte, as before the CMS | Until you switch; and as the instant whole-site rollback |
| `cms` | Pages rendered from **published** content only | After everything is published and checked in the preview |

The mode is stored in `site_settings` (`public.render_mode`). Only the owner can change it. The change needs explicit confirmation, increments `publish_version` and is recorded in the audit log. Switching to `cms` is refused (409 `not_ready`) until the profile, the six homepage sections (about, work, products, experience, consultation, contact) and the skills are published.

In `cms` mode, if rendering fails for any reason (for example D1 is unavailable), the request is answered with the static file instead. The site cannot go blank.

## What each mode affects

| | static | cms |
|---|---|---|
| HTML pages | static files | rendered from published snapshots |
| `css/`, `js/`, `images/` | static files (never through a Function; see `_routes.json`) | same |
| Consultation prices | **published CMS prices** (via `/api/consultation-pricing`) | same |
| Contact form | Web3Forms email + copy in the enquiries inbox | same |
| Uploaded images `/media/…` | served while live content uses them | same |
| `sitemap.xml` | the 12 static pages, no `lastmod` | published, indexable pages with `lastmod` |
| `robots.txt` | generated | same |

Consultation prices now come only from the CMS, in both modes. Until the consultation cards are published, every visitor sees the base price written in the page (₹500).

## Routing (same as the static site)

| Request | Response |
|---|---|
| `/` | homepage |
| `/<slug>` of a published case study | the case study |
| `/<slug>.html`, `/<slug>/`, `/index.html` | 307 to the clean URL (query string kept) |
| case study that was published and is now unpublished, or one of the original 11 pages when unpublished | 404 page (noindex) |
| anything else, including a never-published draft's slug | the homepage, 200, as Cloudflare Pages does today (so a draft's existence is never revealed) |
| `/decisionboard-combined__1_` | the old static copy, unchanged |

Internal links keep their `.html` form, exactly as in the original pages; Cloudflare redirects them to the clean URL.

## Caching

Rendered pages are stored in the Cloudflare edge cache under a key that includes `publish_version`. Each publish, unpublish, rollback, mode switch or live-image replacement increments it, so the next request renders the new version. Nothing has to be purged. Browsers are told `max-age=0, must-revalidate`, so visitors never see an outdated page. The response header `X-CMS-Render: hit|miss` shows which path served the page.

## Private preview

`/admin/preview/<page>` is behind Cloudflare Access and the admin checks, is never cached (`no-store`) and is marked `noindex`.

- `?mode=published`: exactly what `cms` mode shows the public.
- `?mode=drafts`: every current draft.
- `?item=<type>:<id>`: the live site with one item's draft in place (the editor's **Preview** button).
- `?country=US`: consultation prices for a country.

The choice is remembered in an HttpOnly cookie scoped to `/admin/preview`, so links inside the preview stay in the same preview.

Limits of the preview: it runs under the strict admin Content-Security-Policy, so the site's inline `onclick` handlers (mobile menu, form submit) do nothing there. The contact form never sends anything from a preview.

## Uploaded images

Public URL: `/media/<id>/<first 12 hex of SHA-256>/<filename>`. An uploaded file is public **only while published content uses it**. A draft-only or unused file returns 404. Replacing a live file changes its URL; old URLs redirect (302) to the current one. Responses are `immutable`, `nosniff`, sandboxed and allowed cross-origin (for social previews). The original images under `images/` keep their paths and are served as static files.

Deleting an image is refused while any draft, the live site **or any earlier published version** uses it, so every rollback stays possible.

## Geolocation

The visitor's country comes from Cloudflare (`request.cf.country`). The old third-party lookup (ipapi.co) is gone, so visitors' IP addresses are no longer sent to a third party. A `?country=` override is honoured only in local development and in the private preview.

## Parity

`npm run test:rendering` compares every page with the approved original (git `6762b72`) plus the approved changes:

- "Semrush AIO" on tags (prose unchanged);
- no stray line break in the Decisionboard card;
- clean canonical and `og:url` on case-study pages;
- case study 03's inline cursor script replaced by `js/cursor.js` (identical code).

It checks:

- **DOM:** with JavaScript off, elements, attributes, text and JSON-LD are identical. Comments and whitespace are ignored.
- **Pixels:** desktop (1440px) and phone (390px) screenshots with JavaScript on, web fonts blocked and animations frozen. Pages are pixel-identical; images are compared by file, position and size, because Chrome's downscaling of large images varies slightly between runs.

Case study 03's original markup has two unclosed `<div>`s, so its prev/next bar sits inside the last box. This is preserved exactly. Fix it in the editor if you want, then preview it.
