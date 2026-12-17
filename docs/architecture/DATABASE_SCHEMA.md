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

**Integrity:** only one primary and max three gallery images; docs and snapshot types separately; never orphan/release referenced assets. Products may belong to multiple folders without data duplication. System collections are queries. Linked retailers remain separate records; combined rating calculated on demand with source disclosure. Notes sanitised. Import queue recoverable, no auto background restart.

**Indexes:** identity (retailer/product/variant), hash, folder membership, tags, dates and import status; IndexedDB does **not** offer native full-text search. Boolean indexing requires numeric/materialised keys or another compatible scheme. Benchmark appropriate search indexing. All migrations transactionally safe when feasible.

**Defaults:** English, system theme, grid, one image (max three), no snapshot, import concurrency 3, revisit notices, no telemetry/price polling/currency conversion.
**Future-only stores:** price_history, availability_history, tracking_rules, alerts, sync_metadata.
