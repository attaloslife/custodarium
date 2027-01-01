# Database Schema — approved logical baseline (14 IndexedDB stores)
Dexie on IndexedDB; UUIDv4 identifiers; timestamps UTC ISO-8601; original currency ISO-4217, monetary decimal **strings** handled by decimal-safe arithmetic.

| Store | Fields / purpose |
|---|---|
| `products` | id; name, description, brand, manufacturer, model, partNumber, SKU, identifiers; retailer, retailerProductId, seller; sourceUrl, canonicalUrl; selected variation attributes/retailerVariantId; price, shipping, aggregate rating + ratingCount/reviewCount, availability, language/status/favourite/archive/completeness; capturedAt, updatedAt, lastVerifiedAt, deletedAt |
| `specifications` | id/productId/section/name/value/unit/displayOrder |
| `assets` | id/sha256/mimeType/fileSize/width/height/original Blob/createdAt |
| `product_assets` | id/productId/assetId/type/fileName/sourceUrl/isPrimary/displayOrder/capturedAt |
| `thumbnails` | assetId/width/height/mimeType/generated Blob |
| `folders` | id/parentId/name/colour/icon/displayOrder/createdAt/updatedAt |
| `product_folders` | productId+folderId/addedAt |
| `product_links` | id/productIdA/productIdB/relationshipType=same_product/createdAt |
| `notes` | id/productId/sanitised rich-text content/format/createdAt/updatedAt |
| `tags` | id/name/colour/createdAt |
| `product_tags` | productId+tagId |
| `import_jobs` | id/retailer/sourceType/sourceUrl/destinationFolderId/status/counts/persisted queue/timestamps |
| `settings` | typed user preference entries |
| `metadata` | libraryId/schemaVersion/applicationVersion/createdAt/lastBackupAt/migrationStatus |

**Integrity:** only one primary and max three gallery images; docs and snapshot types separately; never orphan/release referenced assets. Move to folder and drag replace previous folder membership by default; product detail can explicitly assign a product to multiple folders (same record, no copy) and uncheck individual memberships via the `product_folders` join table. System collections are queries. Linked retailers remain separate records; combined rating calculated on demand with source disclosure. Notes sanitised. Import queue recoverable, no auto background restart.

**Indexes:** identity (retailer/product/variant), hash, folder membership, tags, dates and import status; IndexedDB does **not** offer native full-text search. Boolean indexing requires numeric/materialised keys or another compatible scheme. Benchmark appropriate search indexing. All migrations transactionally safe when feasible.

**Defaults:** English, system theme, grid, one image (max three), no snapshot, import concurrency 3, revisit notices, no telemetry/price polling/currency conversion.
**Future-only stores:** price_history, availability_history, tracking_rules, alerts, sync_metadata.

## v0.1.0 implementation notes
- Dexie schema version 1 creates the 14 stores with the logical fields above; `product_folders` and `product_tags` use compound primary keys `[productId+folderId]` / `[productId+tagId]`. `metadata` is a singleton record keyed by `libraryId`; `settings` is keyed by `key`.
- IndexedDB cannot index booleans or null consistently, so boolean index filters are materialised as numeric `favouriteKey`, `archivedKey` and `isPrimaryKey` fields maintained by the database services. Root folders (`parentId: null`) are ordered by tree traversal rather than a null index query.
- `assets.sha256` is a unique index; `storeAsset` hashes original bytes locally, stores the original `Blob` unchanged and returns the existing record when content is identical. Removing the last `product_assets` reference deletes the asset and its thumbnail transactionally; deleting a product cleans dependent specifications, memberships, tags, notes, links and unreferenced assets.
- Gallery links enforce a maximum of three `image` assets per product and a single primary image; documents, snapshots and attachments are separate types and do not consume the gallery limit.
- `openDatabase` initialises metadata/default settings and rejects databases whose `schemaVersion` is newer than the running application. Future schema changes add Dexie `version(n)` migrations with upgrade transactions; tests cover a versioned upgrade preserving existing records.
- The `unlimitedStorage` manifest permission was approved for v0.1.0 based on the measured 2 GiB default quota (see decision log and `docs/testing/FEASIBILITY_RESULTS.md`).

## v0.8.0 compare/link implementation notes
- No new stores, indexes or Dexie migrations were added. Manual equivalent-product links continue to use the existing canonical undirected `product_links` records (`relationshipType: 'same_product'`), managed from the product-detail Linked tab.
- Comparison data (side-by-side price/shipping/total, normalized/weighted ratings, disclosures and specification difference rows) is computed on demand in `src/dashboard/compare.ts` from local `products` and `specifications` records; no comparison results, individual reviews or combined-rating snapshots are persisted.
- Price and shipping totals use decimal-safe string arithmetic and are calculated only when both amounts are present in the same original currency. Rating aggregation weights only records with a valid rating and positive valid `ratingCount`; `reviewCount` is display-only and never used as a weight.

## v0.9.0 revisit/snapshot implementation notes
- No new stores, indexes or Dexie migrations were added. Revisit diffs are computed on demand in `src/revisit/diff.ts` from the existing product, its specifications and the current page candidate; approved changes are applied transactionally to `products` and `specifications` using only allowlisted metadata/spec changes and set `products.lastVerifiedAt`. Existing `notes`, `product_folders`, `product_tags`, `product_links`, `product_assets` and `assets` are never deleted or altered by revisit updates except that an approved update may add a new snapshot asset/link.
- Optional snapshots use the existing `assets` record (`mimeType: 'text/html'`, exact sanitised HTML bytes) and `product_assets` link (`type: 'snapshot'`), plus existing default-off `settings.snapshotEnabled`. `settings.revisitNotices` (default true) controls the popup revisit panel. No snapshot history store or automatic version history was added; user-requested snapshots are retained until manually removed from the Snapshot tab.

## v1.0.0-beta.1 configurable storage budget implementation notes
- No new stores, indexes, Dexie migrations or archive-format version/limit changes. A new key/value setting `storageBudgetBytes` defaults to `1073741824` (1 GiB); `0` means Unlimited. Existing databases receive the missing default on open through the existing `ensureDatabaseInitialized` default-seeding loop. The full-archive exportable preference list and `settings/preferences.json` schema include and validate this non-negative safe integer.
- The application-level budget measures stored original files/documents/snapshots plus thumbnails (`assets.originalBlob.size` + `thumbnails.blob.size`); metadata is not counted. SHA-256-identical originals are deduplicated, so reusing an existing asset adds no original bytes. The dashboard footer shows `used of <budget> budget` and exposes 1/2/5/10 GB (1 GB default) plus Unlimited presets (and displays a custom imported value when present), with warning at >=80%, critical at >=95%, and a limit-reached state at >=100%.
- At/over budget, new captures, Quick/Advanced Save, bulk list imports and archive merge/replace imports are blocked transactionally with a message to increase the storage limit in the dashboard footer or delete files; existing data is never deleted and stays readable/editable/exportable. Lowering the budget below current usage only warns. Revisit metadata changes remain allowed; a new snapshot that would exceed the budget is blocked. Lazy thumbnail generation is skipped while the budget is exhausted. No manifest permissions, schema migration or remote code were added.
