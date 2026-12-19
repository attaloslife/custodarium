# Changelog
## Unreleased
- Approved product, UX, architecture, database, archive, retailer integration, privacy/security and master roadmap baseline.
- GitHub foundation documentation.
- Added v0.0.1 foundation scaffold: WXT/Preact/TypeScript MV3 extension shell with minimal popup, placeholder library tab and event-driven background worker.
- Added zero-permission manifest, strict production content security policy and approved branding icons.
- Added locked npm dependencies, Vitest manifest/security tests, README developer build instructions and GitHub Actions CI workflow.
- Added v0.0.2 internal feasibility lab page and automated Brave/CDP scripts for IndexedDB Blob durability/quota, fflate ZIP64 streaming/interoperability, permission/CORS/scripting probes, service worker suspension and idle measurements.
- Added `fflate` 0.8.4 dependency for the ZIP64 feasibility prototype; recorded results in `docs/testing/FEASIBILITY_RESULTS.md` and the decision log.
- Added v0.1.0 core database engine on Dexie/IndexedDB: 14 schema-versioned stores, metadata/default settings initialization, future-schema rejection, migration test coverage, CRUD services, indexed queries, SHA-256 asset deduplication, gallery limits/primary image rules, thumbnails and reference-safe deletion.
- Approved and added the `unlimitedStorage` manifest permission (still no host access); documented in the permission register and decision log.
- Added v0.2.0 universal/manual capture: `activeTab` + `scripting` extraction, JSON-LD/Microdata/Open Graph/visible DOM priority, selected variation attributes and offer matching, canonical URL variant preservation, Quick Save and Advanced Save capture UI, manual fallback, image/document selection with one-primary/max-three rules, bounded original media fetch with optional runtime host permissions, duplicate blocking and transactional local save with SHA-256 dedup.
- Added extraction/capture unit tests and headless Brave fixture smoke test script `scripts/capture/e2e-brave.mjs`; recorded results in `docs/testing/CAPTURE_RESULTS.md` and updated permissions/decision logs.
- Added v0.3.0 offline library dashboard: virtualised grid/table views, nested collapsible/resizable folder sidebar, system collections, offline search/filter/sort, multi-select bulk actions, product detail tabs (overview editing, specifications, gallery, documents, safe rich-text notes, linked records, snapshot placeholder), tags/folders management and trash/restore/permanent delete.
- Dashboard UX update: removed the list view (grid and table remain), added drag-and-drop from product cards/table rows onto sidebar folders, and regression-tested Unsorted removal via detail checkbox, bulk Add to folder and drag-and-drop.
- Added dashboard helper tests and headless Brave dashboard smoke test `scripts/dashboard/e2e-brave.mjs`; 52 tests total; recorded results in `docs/testing/DASHBOARD_RESULTS.md`.
- Improved universal image extraction to prioritise the displayed main product image (Amazon-style `#landingImage`/`data-old-hires`, zoom/dynamic image metadata and product-context scoring) over header/promo banners, and ignored unrelated player/font variation controls.
- Added v0.4.0 Amazon adapter: 14 regional marketplace domains, ASIN/page-type detection and URL normalisation, selected variation/ASIN/price/rating/seller/shipping extraction, specifications extraction and persistence with capture, original-quality image prioritisation, document links, and read-only wishlist/cart/Saved-for-Later discovery foundation.
- Added synthetic Amazon fixture tests and live-verification caveats in `docs/testing/AMAZON_RESULTS.md`; 63 tests total.
- **No store release yet** (AliExpress/eBay adapters, bulk import UI, archive and later milestones are not implemented).
