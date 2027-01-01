# Amazon adapter results — v0.4.0

**Date:** 2026-12-19
**Status:** adapter implementation, synthetic-fixture tests and a **user-reported manual live smoke test on Amazon product pages passed** (2026-12-19). Specific domains/edge cases tested live were not itemised; automated live/regional regression coverage remains pending.

## Lazy-loaded list scroll scan (2027-01-01)

- **Owner report:** the project owner reported that Amazon wishlists also show some kind of lazy loading as the page scrolls.
- **Change:** the Amazon list discovery descriptor now sets `lazyLoadedItems: true` (wishlist and cart/Saved-for-Later list URLs), so popup discovery uses the existing bounded, user-initiated read-only `scanLazyList` scroll scan with the single gentle end-of-list probe and scroll restore. The injected scroll step's item-count selector also recognises Amazon wishlist card markers; the in-page discovery cap was raised from 200 to 500. No new permissions, schema/archive changes, clicks, navigation, pagination requests, retailer APIs, account/cart mutation or persistent observers/polling.
- **End-of-list marker follow-up (2027-01-01, owner report):** the owner reported the Amazon wishlist scan still behaved poorly while the list populated and noted Amazon renders "End of list" at the true end of a wishlist. The scroll step now detects Amazon's explicit `#endOfListMarker` (plus generic end-of-list id/class/testid markers) and reports `endMarker`: `found` stops the scan without a bottom probe/nudge (the final batch is still merged via discovery before stopping), `absent` (Amazon wishlist without the marker yet) prevents a temporarily quiet bottom from ending the scan early and keeps probing within the existing 90-step/45 s/500-item/4-stalled-step bounds, flagging `limited` if the marker still never appears, and `unknown` keeps the prior bottom/no-growth heuristic (e.g. AliExpress, Amazon cart). No new permissions, schema/archive changes, clicks, navigation, pagination requests, retailer APIs, account/cart mutation, persistent observers or polling.
- **Automated verification (synthetic only):** `tests/lazy-scan.test.ts` now covers 14 tests: the synthetic Amazon wishlist fixture lazily appends four ASIN cards after a 4.2 s delayed scroll trigger (longer than one 3.5 s bottom wait) and renders `#endOfListMarker` only on the final batch, verifying two scan steps, all four ASINs, merged positions and starting-offset restore; additional tests verify an absent marker is not mistaken for the end, that persistent absence flags `limited` at the stalled bound, and that a rendered Amazon end marker stops the step without any `scrollTo` probe/nudge. The adapter-flag test covers Amazon wishlist and cart (and AliExpress) while eBay remains unflagged. `npm run verify` passed (typecheck, **200 tests across 24 files**, Chrome MV3 build), packages/verifiers and `scripts/import/e2e-brave.mjs` passed; current zips 28 entries, 209,836 bytes, 758,767 bytes uncompressed, SHA-256 `42f18f513fe5c8c20274819284d49efa10e9c2c5c429baa2028a4b6b0e4323b1` (refreshed after the dashboard storage footer wording clarification; previous marker candidate `f4a7c1d5...` was 209,732 bytes).
- **Limitation:** live Amazon wishlist/cart lazy-load discovery is still pending owner verification; no live compatibility claim is made.

## Implemented scope

- **Regional domain detection** (`src/retailers/amazon/detect.ts`): the 14 approved Amazon marketplace domains (`.com`, `.de`, `.co.uk`, `.fr`, `.it`, `.es`, `.com.tr`, `.ca`, `.co.jp`, `.com.au`, `.nl`, `.pl`, `.com.be`, `.se`) with currency/language metadata, ASIN extraction from `/dp/`, `/gp/product/`, `/gp/aw/d/`, `/product/`, `/gp/offer-listing/` and `asin=` query parameters, page-type detection (`product`, `wishlist`, `cart`, `search`, `unknown`) and URL normalisation that removes tracking parameters while preserving `th`, `psc`, `smid` and `m` variant parameters.
- **Product-page extraction** (`src/retailers/amazon/extract-page.ts`, self-contained for `activeTab` + `scripting.executeScript` after a toolbar click):
  - Title (`#productTitle`), brand (`#bylineInfo` / details), description (product description or feature bullets).
  - Base ASIN and selected-variation ASIN from URL/canonical, hidden `ASIN` inputs and selected swatch metadata; `identifiers` include `asin`, `variantAsin` and detail-table EAN/UPC/GTIN/ISBN values.
  - Selected variation from `[id^="variation_"]` selection labels/swatches and dropdown selects (e.g. Colour/Size).
  - Price parsing with locale-aware decimal/thousand separators and currency symbols/codes plus marketplace fallback; original-currency decimal strings.
  - Rating value/5 scale and rating count from `#acrPopover`/`#acrCustomerReviewText`, with fallback parsing from an Additional details **Customer Reviews** row when the main rating widgets are absent; availability, seller and clearly indicated free/fixed delivery shipping when exposed.
  - Specifications from product overview/technical/detail tables and detail bullets (bounded to 100), stored with the captured product via the v0.1.0 specifications store. Inline `script`/`style`/`noscript`/`template` contents are removed before reading table/detail text, Customer Reviews summary rows are converted to rating fields instead of stored as specifications, and values still containing Amazon metric-script debris are skipped. Existing stored specifications containing such script debris are filtered out of the dashboard detail display without modifying the database record.
  - Original-quality image candidates prioritising `#landingImage`/`#imgBlkFront` high-resolution attributes (`data-old-hires`, zoom/dynamic metadata) before gallery thumbnails; video content excluded; bounded candidate limit.
  - Datasheet/manual/drawing links collected separately as document candidates; videos excluded.
- **List discovery foundation** (`src/retailers/amazon/discover-page.ts`): read-only in-page discovery for wishlist and cart pages, distinguishing Saved for Later items (`listType: 'saved-for-later'`), extracting ASIN/title/URL/image/price and an optional next-page link without clicking, mutating, auto-paginating or bypassing authentication/CAPTCHA. The bulk-import workflow UI/queue remains v0.5.0.
- **Capture integration:** popup selects the Amazon adapter for Amazon product URLs and falls back to the universal extractor if the dedicated adapter cannot read a valid product page; extracted specifications are sanitised, previewed/editable-for-removal in Advanced Save and saved transactionally with the product.

## Automated checks actually run

- `npm run typecheck` — passed
- `npm test` — **104 tests passed** (11 files)
  - `tests/amazon.test.ts` (synthetic JSDOM fixtures only): domain/currency whitelist, ASIN/page-type/URL normalisation, adapter selection, full product fixture extraction (selected variation, parent/variant ASIN, price/shipping, specs, rating, seller, images high-res, document, video exclusion), Additional details script-noise stripping and Customer Reviews rating fallback, US/JP price/rating formats, missing optional fields left absent, wishlist discovery with next page, cart vs Saved for Later discovery, non-Amazon rejection.
  - Capture tests cover specification sanitisation/save with product and existing regression suites (database, dashboard, notes sanitisation, extraction, capture).
- `npm run build` / `npm run build:brave` — passed; popup bundle includes Amazon adapter and self-contained extraction functions.
- Capture and dashboard Brave e2e scripts re-run after final build.

## Not verified yet / limitations

- Automated tests use synthetic fixtures only (no private retailer pages, credentials or cookies). A manual live smoke test by the project owner on Amazon product pages passed on 2026-12-19; a systematic live matrix across all 14 regional domains, authenticated wishlist/cart pages, CAPTCHA/blocked-page handling and real image CDN origins is still pending.
- Amazon list discovery is implemented as adapter foundation only; bulk import preview/queue/UI is v0.5.0.
- Product `reviewCount` may remain absent where Amazon does not expose a separate review count distinct from ratings; no value is invented.
- Dedicated Amazon image original-quality retrieval should be validated against live `data-old-hires`/dynamic-image formats before making compatibility claims in v1 documentation.
