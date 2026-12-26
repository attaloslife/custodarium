# Portable archive results - v0.7.0

**Date:** 2026-12-26
**Status:** unit, security, schema and cross-tool interoperability tests passed; headless Brave archive UI flow passed; user-reported manual full export/import restored products and folder placement. Headed multi-GB browser round trips and cross-browser/OS manual round trips remain pending.

## Implemented scope

- **Archive format:** `.custodarium` standard ZIP/ZIP64 container with `manifest.json`, `README.txt`, `data/*.json` (including `data/assets.json`), original binaries under `assets/{images,documents,snapshots}/`, optional `settings/preferences.json` and `integrity/checksums.json` (SHA-256 of every non-checksum entry's uncompressed bytes). Format, archive schema and application versions are independent; unsupported future format/schema versions are rejected. See `docs/archive-format/SPECIFICATION.md`.
- **Export:** dashboard **Archives** dialog supports full library, selected folders (with descendants and required ancestors, without broken links) and selected products. Full exports include all products, specifications, folders, product/folder links, notes/tags, original images/documents, existing sanitised snapshots and non-sensitive preferences; thumbnails, caches, import queues, permissions, cookies, credentials and diagnostics are excluded. Full exports update `metadata.lastBackupAt`.
- **Streaming implementation:** `fflate` 0.8.4 streaming writer/reader plus a custom strict central-directory/local-header scanner. Text/JSON entries are deflated; already-compressed original assets are stored unchanged. Export streams into an OPFS sink when available (memory fallback), hashes assets while writing and aborts if stored bytes do not match their recorded SHA-256. Export files are cleaned up after download and stale OPFS export files are removed at the next session.
- **Import:** all parsing, checksum verification, JSON schema/foreign-key validation and asset staging to OPFS (memory fallback) complete before any database mutation. Three modes:
  - **Merge (default):** non-destructive; matches products by UUID when identities agree or by retailer + retailerProductId + retailerVariantId, allocates a new UUID for collisions between unrelated retailer records, reuses assets by SHA-256, deduplicates folders/tags/notes/specifications and preserves existing local data and preferences (only missing preferences are added).
  - **Import into folder:** Merge plus destination folder membership for every imported (new or matched) product.
  - **Replace:** only for full archives; requires explicit UI confirmation and offers a full backup export first. Clears all library tables (including thumbnails and import jobs), restores defaults for missing settings and installs archive records/metadata inside a transaction. Failures roll back.
- **HTML safety:** HTML notes and HTML snapshots are sanitised on export and again on import; re-sanitised snapshots get a new SHA-256 and canonical path. Duplicate asset digests (including after sanitisation) are aliased to one canonical asset ID.
- **Machine-readable schemas:** JSON Schema draft 2020-12 files for every archive JSON file are in `docs/archive-format/schemas/v1.0/` (13 schemas: manifest, checksums, products, specifications, folders, assets, product_assets, product_folders, product_links, notes, tags, product_tags, settings).
- **Synthetic sample archive:** `tests/fixtures/archive/sample-library.custodarium` is generated deterministically by `scripts/archive/generate-sample-archive.mjs` using Node built-ins only (an independent ZIP producer, not Custodarium's writer). It contains two independent retailer records, nested folders, a product link, note, tag, specification, preferences, a 1x1 PNG and a synthetic PDF.
- **No new permissions or storage migrations:** the archive feature uses only existing extension permissions/stores; no backend, telemetry, encryption, credentials or remote code.

## Automated checks actually run

- `npm run typecheck` - passed.
- `npm test` - **152 tests passed across 17 files**, including 45 new archive tests:
  - `tests/archive.test.ts` (7): full/folder/product round trips, lossless originals/links/notes/specs/settings, scope exclusions (no thumbnails/import jobs; partial exports omit preferences and broken links), backup timestamp update.
  - `tests/archive-security.test.ts` (28): path traversal/absolute/confusable/duplicate/long paths, symlinks/special files, directory mismatch, encryption/unsupported methods/flags, local vs central header conflicts, overlapping entry ranges, ZIP64 metadata, multi-disk/truncated/trailing-data rejection, declared and actual ZIP-bomb limits, checksum/metadata tampering, manifest/version/count/settings/foreign-key/folder-cycle/gallery/URL validation, active MIME and misplaced asset rejection, merge conflict handling (UUID collisions, identities, notes/tags/settings), transactional rollback for merge and replace, invalid replace preconditions.
  - `tests/archive-sanitize.test.ts` (2): HTML notes and HTML snapshots re-sanitised on import with new digest/path and duplicate digest aliasing.
  - `tests/archive-schema.test.ts` (4): all 13 schemas are draft 2020-12 with Custodarium `$id`/titles; synthetic sample archive, exported full archive and partial archive JSON files validate against every schema; malformed records are rejected.
  - `tests/archive-interop.test.ts` (4): synthetic sample imports losslessly (including exact PNG bytes/dimensions, PDF, folders, link, note, tag, preference, library ID); Custodarium export is read/checksum-verified by independent `fflate` `unzipSync`; export extracted with `bsdtar 3.8.9`, verified, re-packed with `bsdtar --format zip`, re-imported losslessly (2 products, 2 assets, folder, note, spec, link; exact image/document bytes); `bsdtar`-created archive with directory entries reads and imports.
- `node scripts/dashboard/e2e-brave.mjs` - passed against headless Brave production build, including new archive modal assertions:
  - Modal opens from **Archives**, shows title, unencrypted/SHA-256 warnings, export scopes (full/folders/products) and import modes (default Merge), with Import disabled until a file is chosen.
  - Merge import of the synthetic sample archive through the real file input saved 2 products, 2 assets, 2 product-asset links, 1 specification, 1 note, tags, 1 product link, 2 nested folders and recorded memberships.
  - Full export downloaded a `.custodarium` file (via OPFS-capable export path) whose archive was independently unzipped in Node: manifest `full`, 2 products, 2 assets, settings preferences present, README present, no thumbnails/import jobs, checksum list covered every non-checksum entry with matching SHA-256s, and asset bytes matched `data/assets.json`.
  - Import into folder matched both existing products, reused both files, and added both products to the selected Sample Tools folder membership without duplicates.
  - Replace mode kept Import disabled until the confirmation checkbox was checked; the file-change safety reset (changing archive clears confirmation) was exercised; **Export full backup first** produced a verified full backup download; replacing installed exactly the archive library (2 products, sample folders, 2 files, 1 link/note/spec/tag, `theme=dark`, archive library ID, 0 thumbnails/import jobs).
  - An invalid archive showed an error in the modal and left the library unchanged; closing the modal showed the replaced library cards.
- `npm run build:brave` - passed (no dynamic-import warning after static sink import). `npm run zip:brave` - `dist/custodarium-0.7.0-brave.zip` produced.
- **User-reported manual smoke (2026-12-26):** full library export then re-import restored all products in their expected folders. (Manual smoke report; state details and browser/OS were not independently audited.)

## Not verified yet / known limitations

- Archives are **unencrypted** in v1; SHA-256 proves consistency/corruption detection only, not authenticity or tamper resistance.
- Cross-tool tests cover `fflate` sync extraction and `bsdtar 3.8.9` listing/extraction/creation on Windows; Python/other OS tools and cross-browser/OS library round trips remain release gates (one user-reported manual full export/import round trip restored products in their folders).
- The v0.0.2 feasibility prototype streamed a 4 GiB synthetic ZIP64 archive; a full-library multi-GB export/import with real user data in a headed browser was not repeated in this pass.
- JSON Schema validation tests use a focused draft 2020-12 subset validator for the keywords used by the published schemas; cross-record rules (foreign keys, cycles, checksums, gallery limits, path/size/MIME alignment) are enforced by importer tests rather than JSON Schema alone.
- Archive encryption/passwords, incremental/scheduled backups and snapshot creation/revisit updates are not part of v0.7.0.
