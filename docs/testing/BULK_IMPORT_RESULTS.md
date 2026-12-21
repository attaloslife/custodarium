# Bulk import results — v0.5.0

**Date:** 2026-12-21
**Status:** engine, wizard, popup/dashboard entry points, unit tests and headless Brave fixture e2e passed; live Amazon wishlist/cart page discovery + signed-in background fetch remain manual verification items.

## Implemented scope

- **Discovery entry points:**
  - Popup on an Amazon wishlist/cart page runs read-only `discoverAmazonListInPage` (activeTab + scripting), shows a list preview and opens the bulk importer with a sanitised localStorage handoff (items, source, optional next-page link). If no items are found it shows an actionable error.
  - Import page also accepts **pasted product URLs** (one per line, http/https only, deduplicated, Amazon ASIN extracted where possible).
  - Dashboard header **Import** button opens the importer.
- **Import wizard (`import.html`):**
  - Preview with selectable items, title/price/retailer/identifier, Saved-for-Later indicator, and duplicate detection against existing library records (duplicates are shown and disabled from selection; engine also re-checks and skips duplicates). Cart imports group items under separate **Cart (N)** and **Saved for Later (N)** headings with a divider line between them when both are present.
  - Each preview row shows a thumbnail with left/right arrows to choose the saved image from candidate thumbnails. Product-page image candidates are prefetched in the background for up to 50 list items (bounded concurrency 3) using the existing source-tab fetch; list card images remain the fallback when product pages cannot be fetched. The chosen `selectedImageUrl` is persisted in the queue job. List imports save **exactly one chosen image per item** (primary/thumbnail locked to that single image); missing images save metadata only.
  - Destination folder selector (nested folder options or No folder/Unsorted) with an inline **New folder** action: name the folder, optionally choose a parent folder (top level or nested), create it, and it becomes the selected destination immediately.
  - **Load next list page** button when a discovered next-page link exists (background fetch, bounded, read-only, user-clicked).
  - Recent persistent import jobs list with Open to inspect/report/resume/retry.
- **Persistent queue runner (`src/bulk/runner.ts`):**
  - Persists job status, counts and per-item queue (pending/running/succeeded/failed/skipped, attempts, errors, product ID, timestamps) in `import_jobs` after state changes.
  - Bounded concurrency **3**, up to **2 retries** (3 attempts total), pauses/resumes/cancels manually; interrupted `running` items normalise to pending on resume.
  - Enrichment fetches product HTML in the background with `fetch` (no tabs opened or closed), parses it into a detached document and runs the same Amazon/universal extractors used by capture (with universal fallback). For popup-started list imports, product/list fetches run via `scripting.executeScript` in the already-open list tab's page context using the existing `activeTab` grant, so no extra host-permission prompt is shown; keep the list tab open until the import finishes. Pasted-URL imports request optional access to the selected product origins on Start. Saves metadata + **one primary image** (plus thumbnail) and destination folder membership transactionally via the existing capture save pipeline.
  - Duplicate products are skipped (never overwritten); failures record actionable errors; completed jobs produce a partial-success report and **Retry failed** action; no background polling/worker execution after page closes.
  - Sandboxed parsing/validation: URLs http(s) only, credentials-in-URL rejected, handoff items/queue sanitised and bounded (500 items), no account/cart mutation and no CAPTCHA/auth bypass.

## Automated checks actually run

- `npm run typecheck` — passed
- `npm test` - **101 tests passed** (11 files)
  - `tests/bulk-import.test.ts`: handoff sanitisation/merge (including `sourceTabId` and `selectedImageUrl` preservation/validation), discovery conversion, pasted URL parsing/dedupe, Amazon list URL detection, duplicate matching (ASIN/URL/marketplace/trash), runner concurrency+retry+skip+folder+persisted report, retry-failed reset, pause/resume/cancel with persisted state, interrupted running item normalisation, background HTML fetch/parse product+list enrichment bound/rejection checks, list-card metadata fallback and selected-thumbnail single-image saving.
- `npm run build` / `npm run build:brave` — passed (includes new `import.html` entrypoint; production still excludes feasibility lab).
- `node scripts/import/e2e-brave.mjs` — headless Brave fixture e2e passed all assertions:
  - Seeded cart handoff of 3 items (2 cart, 1 Saved for Later) with one existing-library duplicate, one valid product page and one invalid product page, plus existing folder `Imports`; preview grouped them under `Cart (2)` and `Saved for Later (1)` with a divider between.
  - Preview showed 3 items, duplicate disabled/marked `Already in library: Existing Lamp`, 2 non-duplicates auto-selected and Start button `Start import (2 selected)`.
  - Preview loaded the chosen thumbnail in a real Blob `<img>`, exposed two alternate product thumbnails (`1/2` → `2/2`) via the arrow control, and persisted `selectedImageUrl` on the queued item as the only image downloaded for that item.
  - Started import by creating a new nested folder `Imported Batch` under `Imports` via the wizard's **New folder** form; the created folder was auto-selected as destination and persisted with the job and product membership.
  - Seeded handoff carried a `sourceTabId` pointing at an open fixture list tab; trusted click started the persistent job, product HTML was fetched through that source tab context (no permission prompt and no product tabs opened — tab count unchanged), enriched/saved 1 product with primary image + thumbnail + folder membership; invalid item failed after 3 attempts with actionable `Product name is required.` error.
  - Report showed `1 succeeded, 0 skipped (already in library), 1 failed`, status Completed, Retry failed (1) button, persisted job counts `{discovered:2, processed:2, succeeded:1, failed:1}`, and successful recent-job entry after returning to preview.
- Regression: capture + dashboard Brave e2e scripts re-run after final build.

## Post-live-test fixes (2026-12-21)

- **Private/lazy wishlist discovery:** added ASIN-from-href discovery over wishlist item containers without `data-asin` (`[data-id]`, `[data-itemid]`, `[id^="item_"]`, `.g-item-sortable`, reposition params) and a bounded product-link fallback that excludes nav/header/footer/recommendation/carousel regions. Synthetic private-wishlist fixture (links without `data-asin`, header/recommendation links) now discovers the 2 wishlist items only.
- **Missing/incomplete currency:** capture/import normalization now omits a price (and shipping) when the amount is invalid or currency is not a three-letter ISO code instead of throwing “Currency must be a three-letter ISO code when price is set.” Missing fields stay absent; Advanced Save manual price input still validates with an actionable message.
- **Wishlist promo/financial widget filtering:** discovery now scopes wishlist container scan to `#g-items` when present, excludes aside/nav/footer/sponsored/recommendation/similar/carousel regions, filters sponsored labels and financial/payment promo titles (Amazon Visa, Amex, Monthly Payments, credit card/payment plan variants), and only runs the broad link fallback when structured discovery finds no items. Synthetic fixtures verify header/recommendation/Amazon Visa/Monthly Payments/Amex/sponsored entries are ignored.
- **Cart Saved-for-Later classification (2026-12-21 live feedback):** discovery now recognises current Amazon cart containers (`#sc-active-cart`/`#activeCartViewForm` as cart; `#sc-saved-cart`/`#savedCartViewForm`, saved-cart IDs/classes/attributes and localized Saved-for-Later headings as Saved for Later) and adds a saved-section link pass for items missing `data-asin`. Synthetic fixture covers active cart, saved-for-later with `data-asin`, link-only saved item and German "Gespeichert für später" heading.
- **v0.6.0 marketplace list support:** popup list detection and bulk discovery/pagination now dispatch through the shared registry for Amazon, AliExpress and eBay wishlist/watchlist/cart pages; pasted URLs extract AliExpress product IDs and eBay item IDs, and import source labels support Wishlist, Watchlist, Amazon Cart / Saved for Later and generic Cart. Synthetic tests live in `tests/marketplaces.test.ts`; live AliExpress/eBay lists remain pending.
- **Create folder during import (2026-12-21 live feedback):** the destination selector now has an inline **New folder** form (name + optional parent folder), creates the folder locally, refreshes the folder options and selects the new folder as the import destination. Existing folders remain selectable unchanged.
- **No product tabs or broad permission prompt for list imports (2026-12-21 live feedback):** replaced the sequential open-tab/close-tab enrichment with background `fetch` + detached-DOM parsing using the same extractors. The popup handoff passes the source list tab id; enrichment injects a read-only fetch into that already-authorised tab via `activeTab`, so wishlist/cart imports do not open/close product tabs or request additional host permissions. Loading the next list page uses the same source-tab path. Pasted-URL imports still request selected product-origin access on the explicit Start click. Media downloads now omit credentials (`credentials: 'omit'`) so public CORS-enabled image CDNs (including Amazon media hosts) load without extra origin permissions; session cookies are not sent to asset origins.

## Not verified yet / limitations

- Live Amazon wishlist/cart/Saved-for-Later discovery, pagination across real pages and source-tab background enrichment (including Amazon media CORS loading with credentials omitted) require manual testing in a signed-in Brave profile. Automated tests use synthetic fixtures; no credentials/cookies/private pages are collected or stored. The no-tab/no-extra-permission flow still needs the owner's live re-test on the previously failing pages.
- Pause/resume/cancel and retry-failed behavior are covered by runner unit tests; the e2e exercises the completed/partial-report UI path.
- Browser-profile storage estimate/quota still uses the existing `unlimitedStorage` manifest permission; bulk concurrency/network behavior against real retailer rate limits/CAPTCHA pages needs live validation (engine stops with per-item failures and never bypasses).
- Bookmark import (browser bookmarks) is not included in this iteration; pasted URLs and retailer list pages are supported. Bookmarks remain for a follow-up when optional bookmarks permission is decided.
