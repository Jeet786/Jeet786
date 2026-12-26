# Publishing, preview and rollback

Status: built and tested locally (Stage 7). The public site still serves the static files; it starts reading published content in Stage 8.

## The rules

1. **Save draft never changes the live site.** It updates the private draft only.
2. **Publish is per item.** Publishing a case study publishes that case study and nothing else. There is no "publish everything" button, so unrelated drafts can't go live by accident.
3. **Publish needs a review and an explicit confirmation.** The dialog shows exactly what changes on the live site. "Publish now" stays disabled until you tick "I have reviewed these changes".
4. **Only the saved draft you reviewed is published.** The request carries the draft's `updated_at`. If the draft changed after you opened the review, publishing is refused (409) and the review reloads.
5. **Only the owner role can publish, unpublish or roll back.** An `editor` account can edit and save drafts and view previews.

## Extra confirmations

| Situation | What you must do |
|---|---|
| A consultation card's base price, currency or any of the regional prices would change (including its first publish) | Tick "I confirm these prices should go live". The dialog lists every price that changes. |
| The homepage SEO is set to noindex | Type `NOINDEX HOMEPAGE`. Needed when saving and again when publishing or rolling back. |

## What blocks publishing

- **Invalid draft:** a field fails validation. Fix it in the editor.
- **Unpublished dependency:** a project card links to a case study that isn't published. Publish the case study first.
- **No changes:** the live site already shows this exact version.

## Unpublish

- Takes an item off the live site and out of listings and the sitemap.
- Its draft and every published version are kept.
- The profile, skills and homepage sections can't be unpublished. Hide a section with its "Visible" setting instead.
- A case study that a published project card links to can't be unpublished until the card is unpublished or changed.
- A published item can't be deleted. Unpublish it first. Deleting keeps its version history.

## Version history and rollback

- Every publish stores a complete, permanent snapshot: all fields, child lists (rows, prices, technologies) and SEO.
- Draft saves are also kept: the newest 50 per item.
- Version numbers are shared by draft saves and publishes. That's why published versions may be numbered v2, v4 and so on. Tick "Show draft saves" to see them all.
- **Roll back** makes an earlier published version live again and restores the draft to it completely. It is recorded as a new version, so a rollback can itself be undone.
- If the draft has saved changes that were never published, rollback asks you to confirm discarding them. They stay in the history as a draft save.
- Rollback is refused when:
  - the version is already live;
  - its URL slug is now used by another item;
  - an image it uses has since been deleted (`rollback_invalid`).
- Price and noindex confirmations apply to rollbacks too.

## Data written by a publish

All in one D1 batch:

1. Insert the publish revision. The insert is guarded on `updated_at`.
2. Point the item at it: `status = 'published'`, `published_revision_id`, `published_at`. If the guard in step 1 failed, the foreign key aborts the whole batch, so a stale request changes nothing.
3. Add a `publication_history` row.
4. Increment `publish_version`. In Stage 8 this invalidates the cached public pages.
5. Add an `audit_log` row.

## API

All endpoints are under `/api/admin/content/:type/:id`. They need Cloudflare Access sign-in. Writes also need the same Origin, `X-Requested-With: portfolio-admin` and JSON.

| Method and path | Body | Notes |
|---|---|---|
| `GET …/publish` | – | Preview: changes, requirements, blockers |
| `POST …/publish` | `{ confirm: true, expected_updated_at, confirmations?, note? }` | Owner only |
| `POST …/unpublish` | `{ confirm: true, expected_updated_at, note? }` | Owner only |
| `GET …/revisions` | – | Versions and publishing events |
| `GET …/revisions/:rid` | – | Snapshot, changes vs live and vs draft |
| `POST …/rollback` | `{ revision_id, confirm: true, expected_updated_at, discard_draft_changes?, confirmations?, note? }` | Owner only |

## Tests

`npm run test:publishing` (`scripts/test-stage7.mjs`) checks the following, with screenshots in `scripts/.screens/stage7-*.png`:

- permissions;
- preview;
- every failure case;
- success, isolation and concurrency;
- history;
- rollback: full restore, protected drafts, slugs, deleted images;
- consultation prices;
- noindex;
- unpublish, dependencies and delete;
- SQL-level atomicity;
- the public site staying static;
- the dashboard on desktop and on a phone.
