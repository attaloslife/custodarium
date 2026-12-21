# AliExpress and eBay adapter results - v0.6.0

**Date:** 2026-12-21
**Status:** adapter detection, URL normalisation, synthetic-fixture product extraction and read-only list discovery implemented and unit-tested; live AliExpress/eBay pages and signed-in lists have not been validated yet.

## Implemented scope

- **AliExpress adapter (`src/retailers/aliexpress/`):**
  - Host detection for `aliexpress.com` regional subdomains and `aliexpress.us`; product/variant URL normalisation (`/item/<id>.html`, `/i/<id>.html`, `productId` query) preserving `skuId`/`sku_id`.
  - Page-type detection for product, wishlist (`/wishlist`, `/my-wishlist`, `/wish-list`, `/wish-manage`, `/wish_manage`, `wishlist.*`, old `my.aliexpress.com/wishlist/...`, hash routes; search `/w/wholesale-wish...` excluded), cart (`/cart`, `/shoppingcart`, `cart.*`) and search; retailer host normalisation (`aliexpress.com`/`aliexpress.us`).
  - Self-contained product extractor usable both via `activeTab` injection and detached DOM parsing: JSON-LD Product/Microdata/meta priority plus AliExpress DOM selectors for title, current price, high-resolution media (strips CDN resize suffixes), selected SKU properties/selects, store/seller, product rating/count, availability, shipping, specifications/property list, description, identifiers (product ID, SKU ID, EAN/UPC/GTIN) and accessible PDF/document links.
  - Read-only wishlist/cart list discovery: bounded product-link scan across the rendered DOM, excluded nav/header/footer/recommendation/sponsored regions, product ID dedupe, title/price/image extraction, next-page link, max 200 items. Wishlist hardening adds current wish-manage `productCardV2--productCard` parsing (`operator_<id>` sibling `data-id`, inline/computed `background-image` product image divs preferred over Choice/badge/icon images, `title--sideTitleText` titles, split-char price display), `data-product-id`/`data-productid`/`data-item-id`/`data-itemid`/`data-goods-id`/`data-goodsid` card detection, query-parameter product links (`productId`/`itemId`), nested/obfuscated card climbing, open shadow-root and same-origin iframe traversal, no-anchor fallback URLs, longest-text-node title fallback, currency-pattern price fallback, hash-route detection and a bounded embedded-script product-list fallback when rendered DOM yields no items.
  - Embedded-script product state fallback (`window.runParams`/initial-state-style scripts) for background-fetched server HTML with little rendered product DOM: product ID, title, formatted price/currency, store name, rating/rating count, full `imagePathList` gallery URLs (added even when `og:image` already supplied one image) and SKU ID (bounded script scan, no script execution). Verified against a live public AliExpress product HTML sample returning 6 gallery images.
- **eBay adapter (`src/retailers/ebay/`):**
  - Marketplace host detection for 25 eBay domains (`ebay.com`, `ebay.de`, `ebay.co.uk`, `ebay.com.au`, etc.); item ID extraction from `/itm/...`, legacy `/itm/title/<id>`, `/p/<id>` and `itemId` query; canonical URL normalisation preserving `var`/`hash`.
  - Page-type detection for product, watchlist (`watchlist.*`, `/watchlist`, `/mye/myebay/watchlist`, `/sch/watching`), cart and search; watchlist/cart list URLs excluded from product capture routing.
  - Self-contained product extractor: JSON-LD/meta priority plus eBay DOM selectors for title, price, condition, item specifics (`ux-layout-section-evo`, legacy item-specifics table), auction/listing fields (current bid, listing format, bids, time left), shipping, seller, product-only rating (seller feedback excluded), availability, images (upgraded known thumbnail size segments to `s-l1600`), selected variations, brand/MPN/model/EAN/UPC/GTIN, EPID, description and accessible PDF links.
  - Read-only watchlist/cart list discovery with excluded chrome/recommendation regions, bounded link scan, canonical item URLs, price/image extraction, next-page link, max 200 items.
- **Registry, capture and bulk integration:**
  - `selectRetailerIdForUrl` and `captureAdapterForUrl` now return Amazon, AliExpress, eBay or universal adapters; dedicated extraction falls back to the universal extractor if a dedicated adapter cannot produce a valid product.
  - Popup detects Amazon, AliExpress and eBay list pages through `listDiscoveryAdapterForUrl` and labels Wishlist, Watchlist, Cart, or Amazon Cart / Saved for Later previews.
  - Bulk import discovery/pagination dispatches to the matching adapter; pasted URLs extract Amazon ASIN, AliExpress product ID and eBay item ID; duplicate matching stays marketplace-aware (AliExpress regional hosts share the same product path).
  - Import wizard source labels support Wishlist, Watchlist, Amazon Cart / Saved for Later and generic Cart; cart preview grouping remains.
- **Bulk enrichment fallback for cross-origin regional redirects:** AliExpress product URLs on `www.aliexpress.com` can redirect to a regional subdomain (e.g. `tr.aliexpress.com`) which browser CORS blocks for background fetch (`Failed to fetch`). When list-derived items fail with a network/fetch error after normal retries, the importer now saves a genuine list-card candidate using the visible title, product ID, visible price/currency and visible image URL (visible image saved as primary; metadata-only if image download fails). Pasted URLs and non-fetch errors keep normal failure reporting; full product extraction is still preferred whenever fetching succeeds.
- **Optional AliExpress full preview/details:** a user-clickable **Load AliExpress thumbnails & full details** button appears on AliExpress list previews and requests narrow optional AliExpress domain access only on that click. When granted, preview thumbnails are populated from the full product gallery and imports use full product extraction; when denied/skipped, card thumbnails and list-card metadata fallback continue to work. Choice/badge/icon images are filtered so list-card thumbnails show the real product picture. Because AliExpress loads product prices via a separate page request that is not present in fetched HTML, successful product extraction now fills any missing price/currency (and image when absent) from the visible list-card metadata; extracted values still take precedence.
- **Permissions/privacy:** no new manifest permissions, content scripts, remote code, credentials/cookies collection or account mutations. Live pages must be user-opened; extractors use the existing `activeTab` + `scripting` path for capture and the existing source-tab/background fetch path for bulk enrichment, with media fetched without credentials.

## Automated checks actually run

- `npm run typecheck` - passed
- `npm test` - **101 tests passed** (11 files)
  - `tests/marketplaces.test.ts` (13 tests): AliExpress/eBay host/page-type/ID detection, URL normalisation, synthetic product extraction (price, variation, media, seller, rating, shipping, specs, identifiers, JSON-LD and embedded-state fallbacks), synthetic wishlist/watchlist/cart discovery with current `productCardV2`/obfuscated/no-anchor cards, promo exclusion and next-page links, registry selection/capabilities, pasted URL parsing, watchlist handoff and background enrichment/discovery.
  - `tests/bulk-import.test.ts` (11 tests): includes list-card metadata fallback price parsing/runner fallback, preview-selected single-image handling and while pasted URLs still fail normally.
- `npm run build` / `npm run build:brave` - passed (production `dist/chrome-mv3` and `dist/brave-mv3`; extension total 457 kB; new `registry` chunk includes AliExpress/eBay adapters and embedded-state fallback; feasibility lab still excluded).
- Headless Brave fixture e2e regression after final build:
  - `node scripts/capture/e2e-brave.mjs` - passed.
  - `node scripts/dashboard/e2e-brave.mjs` - passed (including storage footer and delete-all expectations).
  - `node scripts/import/e2e-brave.mjs` - passed (cart grouping, create-folder flow, source-tab background fetch, no extra tabs opened, partial report).
- `npm run zip:brave` - produced `dist/custodarium-0.6.0-brave.zip` (117 kB).

## Not verified yet / limitations

- Live AliExpress and eBay product pages, variants, watchlists/carts and signed-in lists require manual user-driven verification in Brave; no compatibility claim is made for live regional markup until then. Selectors are implemented defensively with JSON-LD/meta/universal fallback.
- AliExpress live pages are heavily JavaScript-rendered; background HTML fetch may need a live retest to confirm embedded data is present without executing page scripts. No authentication/CAPTCHA bypass or account mutation exists; failures are reported per item.
- eBay item-description iframes are not parsed; description falls back to JSON-LD/meta/visible text where available.
- Live rate limits/CAPTCHA responses are handled as per-item failures with retries, never bypassed.
- Browser bookmark import remains deferred.
