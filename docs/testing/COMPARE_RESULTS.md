# Compare/link results - v0.8.0

**Date:** 2026-12-26
**Status:** unit tests, typecheck, production build and headless Brave dashboard e2e comparison flows passed. No new manifest permissions, host access, background work or database schema migrations were added.

## Implemented scope

- **Manual links and entry points:** existing product-detail **Linked** tab manual link/unlink/open actions remain unchanged and keep each retailer record independent. Comparison opens from:
  - the dashboard bulk bar **Compare (N)** button when two or more products are selected (disabled for a single selection), and
  - the product-detail Linked tab **Compare linked products (N)** button, which compares the current product with its directly linked records and closes the detail panel before showing the comparison dialog.
- **Offline comparison dialog:** `src/entrypoints/dashboard/CompareModal.tsx` shows saved primary thumbnails, retailer/seller/capture date/archive-trash flags, optional **Open details** actions, and local-only side-by-side tables. No network request is made.
- **Price, shipping and totals:** `src/dashboard/compare.ts` validates stored decimal amounts/currency codes, adds price + shipping with BigInt decimal-string arithmetic only when both amounts are present in the same original currency, and never treats missing shipping as zero. Price, shipping and total rows rank/highlight the lowest value only when every compared record has a valid value in the same original currency; mixed currencies show a currency-mismatch message and missing values show a missing-data message without invented ranks. No currency conversion is applied.
- **Ratings:** ratings are normalized to a 5-star scale (`value / scale * 5`). The combined rating is a weighted average using only records with a valid rating and a valid positive integer `ratingCount`; `reviewCount` is displayed as **not weighted** and never used as a weight. Excluded records list their reasons (missing rating, invalid rating, missing/zero/invalid rating count). The panel discloses per-record original/normalized values and sources, missing populations, the independent-population assumption and potential overlap warnings when compared records share a retailer, seller, source URL or rating source. Seller feedback is never included and no individual reviews are stored.
- **Specifications:** specifications from compared products are aligned case-insensitively by section and name (duplicate identical values are collapsed), known Amazon metric-script debris is hidden defensively, and differing or missing cells are highlighted. Rows where every product has the same value are not highlighted.
- **No schema/archive changes:** product links use the existing `product_links` store; comparison is computed on demand and not persisted. The v1.0 `.custodarium` archive format is unchanged.

## Automated checks actually run

- `npm run typecheck` - passed.
- `npm test` - **163 tests passed across 18 files**, including 11 new comparison tests in `tests/compare.test.ts`:
  - decimal-string addition/comparison without floating-point drift and invalid-input handling;
  - 5-star rating normalization and invalid-scale/value rejection;
  - same-currency price/shipping/total ranking and lowest-product highlighting;
  - mixed price/shipping currency totals, missing price/shipping, and cross-currency price ranking refusal;
  - weighted rating normalization across 5/10/100 scales using valid rating counts;
  - exclusion of missing, zero, invalid and review-only counts with disclosed reasons;
  - no usable rating population producing no combined rating;
  - source disclosure and retailer/seller/source-URL/rating-source overlap warnings without merging records;
  - case-insensitive spec matching, duplicate collapsing, missing/different cell highlighting, script-noise filtering and empty specs.
- `npm run build` / `npm run build:brave` - passed.
- `node scripts/dashboard/e2e-brave.mjs` - passed against the headless Brave production build; all assertions passed including new comparison coverage:
  - bulk **Compare (1)** is disabled with one selected product; selecting two products and clicking **Compare (2)** opens the comparison modal;
  - compare dialog showed `Cordless Drill Pro` and `Workshop Lamp` with side-by-side price values in EUR, highlighted the lower `49.99 EUR` price, showed missing shipping without ranking, and showed totals as `Not calculated (shipping missing)`;
  - rating panel showed `4.7 / 5` from `1,234` ratings for the single rated record, disclosed the unrated `Workshop Lamp` as excluded, disclosed the independent-population/overlap assumption and that seller feedback is never included;
  - specifications table showed a single visible `Battery / Voltage` row (`18 V` versus `Not recorded`) with the missing/different cell highlighted and the stored script-debris specification hidden;
  - all four disclosure entries were rendered; closing the dialog cleared selection;
  - product-detail Linked tab **Compare linked products (2)** opened the same two-product comparison, closed the detail panel, highlighted the same lower price, and Escape closed the comparison dialog;
  - no unexpected console errors.
- `npm run zip:brave` - produced `dist/custodarium-0.8.0-brave.zip`.
- **User-reported manual smoke (2026-12-26):** 2-product and 3-product offline comparisons were tried and reported working.

## Not verified yet / known limitations

- Rating-overlap warnings are heuristic (same retailer, seller, source URL or rating source) plus a general independent-population disclosure. True reviewer overlap cannot be determined without individual review data, which Custodarium deliberately does not store; the combined rating remains a transparent estimate and should not be treated as a verified deduplicated score.
- Currency conversion, automatic equivalent-product matching, price/availability history, advanced comparison and seller-feedback compilation remain outside v0.8.0.
- The comparison dialog renders all compared columns and specification rows in the DOM; very large multi-selections were not performance-benchmarked. Normal two-to-several-product comparisons are covered by the unit and browser tests above.
- No live-retailer or cross-browser verification was required for this local-only feature; overall release gates for retailer coverage, archives, updates/snapshots and hardening remain tracked in the roadmap and GitHub issues.
