# Retailer Integration Architecture — approved baseline
Three-level strategy: dedicated retailer adapter → universal structured/meta/visible DOM extraction → manual user-assisted capture. All extraction must correspond to the **currently selected variant**.

**Initial targets (unverified):** Amazon multi-region (.com/.de/.co.uk/.fr/.it/.es/.com.tr/.ca/.co.jp/.com.au/.nl/.pl/.com.be/.se) including ASIN, wishlist/cart/Saved for Later; AliExpress product/variant pricing and wishlist/cart; eBay listing/variant/condition/auction data and watchlist/cart. Shipping/seller/ratings only if exposed. Ratings refer to products, not seller feedback. All regional claims require live tests before advertising support.

**Contract proposal:** detectRetailer, detectPageType, getCapabilities, extractProduct, extractVariation, extractImages, extractSpecifications, extractDocuments, extractRating, extractSeller, extractShipping, discoverListProducts, normaliseUrl, getProductIdentifier, checkForChanges.

**Universal priorities:** Schema.org Product/JSON-LD → Microdata → Open Graph → page metadata → visible DOM → manual selection. Reconcile conflicting data with source provenance, don't blindly trust first match.

**Bulk:** detect list → discover/paginate → preview/select/dedup → queue → bounded product enrichment and one primary media → local save → report/retry. Three concurrent operations proposed; two retries on transient failure. Pause on retailer limits; never bypass CAPTCHA, log in on behalf of user, change carts, place orders or extract cookies/credentials.

**Lifecycle:** lazy adapters, authorised host access, no idle polling, bundled code only, sanitised fixtures, per-retailer regression suite, local known-capability status. Canonical URL must preserve variation-defining query parameters.

**Future dedicated adapters (14):** Temu, Etsy, Alibaba, Banggood, Skroutz, Trendyol, Hepsiburada, DigiKey, Mouser, RS Components, Farnell, McMaster-Carr, MISUMI and Conrad.

## v0.4.0 implementation notes
- Amazon adapter modules live under `src/retailers/amazon/` (`detect.ts` for 14 marketplace domains, URL/ASIN normalisation and page-type detection; `extract-page.ts` as a self-contained user-initiated page extractor; `discover-page.ts` as read-only wishlist/cart/Saved-for-Later discovery foundation). `src/retailers/registry.ts` selects Amazon for Amazon product URLs and falls back to the universal extractor if dedicated extraction yields no valid product.
- No credentials/cookies are collected and no automatic account or cart actions exist. Live regional/authenticated validation is tracked separately from synthetic fixture tests; compatibility is not claimed until tested.

## v0.5.0 bulk import implementation notes
- Bulk modules live under `src/bulk/` (handoff sanitisation/merge, pasted URL parsing, duplicate matching, background fetch/detached-DOM enrichment/discovery, persistent concurrency-bounded `BulkImportRunner`). `src/entrypoints/import/` provides the preview/queue/report wizard; popup detects Amazon wishlist/cart pages and dashboard exposes an Import button.
- Import enrichment uses background `fetch` plus detached `DOMParser` documents (no tabs opened/closed) and the existing extractors, saves metadata + one primary image/thumbnail + optional folder membership, skips duplicates, and records per-item attempts/errors in `import_jobs`. For popup-started lists, fetches execute in the already-open source list tab via `activeTab`/`scripting` so no extra permission prompt is needed; pagination is a user-clicked background discovery step; no automatic account actions or CAPTCHA/auth bypass. Media fetches omit credentials.
- Live regional/authenticated list verification remains manual; browser bookmark import awaits an optional bookmarks permission decision.

## v0.6.0 AliExpress/eBay implementation notes
- AliExpress adapter modules live under `src/retailers/aliexpress/` (`detect.ts`, self-contained `extract-page.ts`, read-only `discover-page.ts`); eBay adapter modules live under `src/retailers/ebay/`. `src/retailers/registry.ts` selects dedicated adapters for product URLs and list discovery, falling back to universal extraction when dedicated extraction cannot produce a valid product.
- AliExpress detection supports `aliexpress.com` regional subdomains and `aliexpress.us`, product/variant URL normalisation (`/item/<id>.html`, `/i/<id>.html`, `productId` query, preserved `skuId`/`sku_id`), wishlist/cart/search page types, JSON-LD/meta + site-specific extraction (price, media, selected SKU, seller, rating, shipping, specs, identifiers) and read-only wishlist/cart discovery.
- eBay detection covers 25 marketplace domains, item IDs from `/itm/...`, `/p/...` and query parameters, canonical listing URLs preserving `var`/`hash`, watchlist/cart/search page types, condition/auction/listing facts, product-only ratings, item specifics, seller/shipping/media and read-only watchlist/cart discovery.
- Popup list detection and bulk discovery/pagination dispatch through the shared registry; handoff source types cover wishlist, watchlist and cart. No new permissions, background polling, content scripts or remote code were added. Live regional/authenticated pages remain unverified and tracked in `docs/testing/ALIEXPRESS_EBAY_RESULTS.md`.
