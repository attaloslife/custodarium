# Custodarium Portable Archive Specification v1.0

**Extension:** `.custodarium` (standard ZIP/ZIP64 container)
**Format identifier:** `custodarium`
**Format version:** `1.0`
**Implemented:** v0.7.0 (unreleased)

A `.custodarium` archive is an unencrypted, public, standard ZIP/ZIP64 file containing UTF-8 JSON records and original native binary assets with SHA-256 integrity checksums. It remains readable with ordinary ZIP tools and a text/JSON editor without Custodarium, an Attalos account or any proprietary server.

## Layout

```text
MyLibrary.custodarium
├── manifest.json
├── README.txt
├── data/
│   ├── products.json
│   ├── specifications.json
│   ├── folders.json
│   ├── assets.json
│   ├── product_assets.json
│   ├── product_folders.json
│   ├── product_links.json
│   ├── notes.json
│   ├── tags.json
│   └── product_tags.json
├── assets/
│   ├── images/
│   ├── documents/
│   └── snapshots/
├── settings/
│   └── preferences.json          (only when includesSettings is true)
└── integrity/
    └── checksums.json
```

All JSON files are UTF-8, pretty-printed with two-space indentation and a trailing newline, and contain top-level arrays except `manifest.json` and `integrity/checksums.json`.

## Manifest (`manifest.json`)

Required fields:

| Field | Value |
|---|---|
| `format` | `"custodarium"` |
| `formatVersion` | `"1.0"` |
| `schemaVersion` | Positive integer database schema version; newer than the importer supports is rejected |
| `applicationVersion` | Non-empty Custodarium version that created the archive |
| `archiveId` | Unique id for this archive file |
| `libraryId` | Id of the exported library |
| `archiveType` | `"full"`, `"folders"` or `"products"` |
| `createdAt` | ISO-8601 timestamp |
| `application` | `"Custodarium"` |
| `publisher` | `"Custodarium"` |
| `encoding` | `"UTF-8"` |
| `contents` | Exact counts for products, specifications, folders, assets, productAssets, productFolders, productLinks, notes, tags, productTags and settings |
| `includesSettings` | Boolean; must be `true` for `full` archives and `false` for partial archives |
| `integrityAlgorithm` | `"SHA-256"` |

## Data files

- `data/products.json`: products including retailer, source/canonical URLs, selected variation, price/shipping, rating/counts, favourite/archive/status flags, captured/updated/lastVerified/deleted timestamps and completeness. Original record UUIDs are preserved.
- `data/specifications.json`: specification rows including section, name, value, optional unit and display order.
- `data/folders.json`: folder hierarchy including `parentId`, display order, optional colour/icon and timestamps.
- `data/assets.json`: one row per unique original binary asset (`id`, `sha256`, `mimeType`, `fileSize`, optional `width`/`height`, `createdAt`, `path`). Binary bytes live only under `assets/`; content is never embedded in JSON.
- `data/product_assets.json`: links between products and assets with `type` (`image`, `document`, `snapshot`, `attachment`), optional file name/source URL, primary flag, display order and capture timestamp. At most three image links per product and exactly one primary image when images exist.
- `data/product_folders.json`: product/folder memberships (`productId`, `folderId`, `addedAt`).
- `data/product_links.json`: manual links between independent product records (`same_product`), canonicalised so `productIdA < productIdB`.
- `data/notes.json`: plain or sanitised HTML notes.
- `data/tags.json` and `data/product_tags.json`: legacy-compatible tags and tag memberships.
- `settings/preferences.json`: array of `{key, value, updatedAt}` for exportable non-sensitive preferences only (`language`, `theme`, `libraryView`, `defaultImageCount`, `maxGalleryImages`, `snapshotEnabled`, `importConcurrency`, `revisitNotices`, `storageBudgetBytes`). `storageBudgetBytes` is a validated non-negative safe integer (`0` = Unlimited; default `1073741824` = 1 GiB) and is included in full archives. Present only for full archives.

## Scope rules

**Full export (`archiveType: "full"`):** all products, metadata, specifications, folder and product relationships, links, notes/tags, original images/documents, existing sanitised snapshots and non-sensitive preferences. **Always excluded:** generated thumbnails, caches, import queues (`import_jobs`), browser permissions, cookies, credentials, diagnostics and any non-exportable setting.

**Folder export (`archiveType: "folders"`):** selected folders, their descendant folders, and ancestor folders required to preserve hierarchy; products in the selected/descendant folders; each included product's specifications, notes, assets, tags and internal links where both linked products are included. Preferences are excluded. Only links with both endpoints included are written, so partial exports never contain broken relationships.

**Product export (`archiveType: "products"`):** selected products, their folders (including ancestors required for hierarchy), specifications, notes, assets, tags and links where both endpoint products are included. Preferences are excluded.

## Canonical path and asset naming rules

Every ZIP entry name must be UTF-8 and must match one of these exact forms after decoding:

- File paths: `/`-separated segments matching `[A-Za-z0-9][A-Za-z0-9._-]*`, at most 512 characters total, no leading `/`, no `\`, no control characters, no empty segments, no `.`/`..` segments, no segment ending in `.` and no `..` substring within a segment.
- Only these content paths are allowed: `manifest.json`, `README.txt`, `integrity/checksums.json`, `settings/preferences.json`, the ten `data/*.json` files above, and canonical asset files.
- Optional directory entries must use a trailing `/` and may only be `data/`, `integrity/`, `settings/`, `assets/`, `assets/images/`, `assets/documents/` or `assets/snapshots/`. Directory entries must carry no file data.
- Entry names are compared after NFC normalisation and lower-casing; duplicate or case/Unicode-confusable names are rejected.
- Canonical asset path: `assets/(images|documents|snapshots)/<sha256>.<ext>`, where `<sha256>` is the lowercase 64-character hexadecimal SHA-256 digest of the uncompressed original bytes and `<ext>` is derived from the asset's declared MIME type:

| MIME type | Extension |
|---|---|
| `image/jpeg` | `jpg` |
| `image/png` | `png` |
| `image/webp` | `webp` |
| `image/avif` | `avif` |
| `image/gif` | `gif` |
| `image/bmp` | `bmp` |
| `image/svg+xml` | `svg` |
| `application/pdf` | `pdf` |
| Microsoft Office / CSV / plain text / HTML / STEP / IGES / DXF / DWG / ZIP | `doc`/`docx`/`xls`/`xlsx`/`ppt`/`pptx`/`csv`/`txt`/`html`/`xhtml`/`step`/`iges`/`dxf`/`dwg`/`zip` |
| Anything else | `bin` |

- The asset `path`, `sha256`, `mimeType` and `fileSize` in `data/assets.json` must match the actual ZIP entry's uncompressed bytes and size.
- Each asset lives in `images`, `documents` or `snapshots` consistent with at least one product-asset link type. Product image links are restricted to safe raster image MIME types (`image/jpeg`, `image/png`, `image/webp`, `image/avif`, `image/gif`, `image/bmp`); snapshots allow those image types or HTML (`text/html`, `application/xhtml+xml`).
- On export, stored HTML snapshots are sanitised (inert allowlisted structural HTML/text with safe links only, remote content removed), re-hashed and written under the sanitised digest/path; duplicate sanitised digests are aliased to one canonical asset entry and link. On import, HTML snapshots are sanitised again, re-hashed, and stored under their new digest/path. If two archive assets resolve to the same digest (for example after sanitisation), the duplicate is aliased to the canonical asset id.

## Checksums (`integrity/checksums.json`)

```json
{
  "algorithm": "SHA-256",
  "checksums": {
    "manifest.json": "<64 lowercase hex characters>",
    "...": "..."
  }
}
```

Every content entry other than `integrity/checksums.json` (including `README.txt`) must be listed with the SHA-256 digest of its **uncompressed** bytes. `checksums.json` must not list itself. Unlisted entries, missing checksummed entries, malformed digests and mismatches are rejected. Checksums prove consistency of the archive contents; they are not a signature and do **not** prove authenticity, origin or that the archive was not tampered with and re-checksummed.

## ZIP/ZIP64 container constraints

- Standard single-disk ZIP or ZIP64. Multi-disk archives are rejected.
- UTF-8 entry names (decoded strictly); only store (`0`) and deflate (`8`) compression methods are accepted. JSON/text entries are normally deflated; already-compressed original images and PDFs are stored unchanged.
- No encryption (including traditional, strong-encryption flag `0x2000`, or masked header bits), no unsupported general-purpose flags, version-needed above 45 is rejected, and no symlinks or special file types.
- Central directory and local headers must agree on path, method, flags (apart from the streaming data-descriptor bit allowed only in the local header), sizes and bounds. Data descriptors are read through the streaming decoder using central-directory sizes.
- No duplicate local headers, no overlapping entry data ranges, no truncated headers/directories, no trailing central-directory bytes and no invalid ZIP64 locator/record structures.
- Import limits are defensive upper bounds (configurable in code and not record-count product limits): default maximum 100,000 entries, 64 MiB per JSON entry, 1 GiB per asset entry, 16 GiB total uncompressed bytes and 512-character paths. Actual bytes decompressed are enforced against the declared sizes and limits (ZIP-bomb defence). There is no artificial product/library item-count cap beyond the configurable storage budget (default 1 GiB, user-raisable/Unlimited), browser storage, disk and these security bounds.

## Import modes and conflict resolution

- **Merge (default, non-destructive):** adds missing records; preserves existing local products, notes, folders, settings and originals. Products are matched by archive UUID when identities do not conflict, or by retailer + retailerProductId + retailerVariantId. A UUID collision between unrelated retailer records allocates a new UUID and keeps both records. Existing assets are reused by identical SHA-256. Folders match by parent + normalised name; tags match by name or compatible id; notes and specifications are deduplicated without overwriting; gallery limits and single-primary rules are enforced; existing preferences are never overwritten, only missing preferences are added.
- **Import into folder:** Merge mode plus every imported (new or matched) product receives membership in the selected existing destination folder.
- **Replace:** requires a `full` archive and no destination folder. After full validation and staging it checks the archive's effective storage budget (archive `storageBudgetBytes` when present/valid, otherwise the existing local budget for older archives), clears the local library tables (including thumbnails and import history) inside one transaction, restores that budget/defaults for other missing settings, installs archive products/folders/assets/notes/settings, and creates library metadata from the manifest with the current schema and application version. The UI requires explicit confirmation and offers a full backup export first; failures roll back. An import whose added unique assets would exceed the effective budget is rejected before any database mutation, with existing data untouched.
- **Storage budget enforcement:** Merge checks existing files + newly added unique assets against the current budget; Replace checks the archive files against the archive's effective budget. Captures, Quick/Advanced Save, bulk list imports and revisit snapshot additions use the same app-level budget (original files + thumbnails; `0` = Unlimited). At/over budget, new writes are blocked with an "increase the storage limit ... or delete files" message; existing data remains readable/editable/exportable, and lowering a budget below current usage only warns.

All validation, checksum verification and asset staging complete before database mutation. Merge and Replace run inside Dexie transactions and roll back on failure.

## Security and privacy

Treat every archive as hostile: reject traversal/absolute/confusable paths, duplicate entries, symlinks, unsupported versions/algorithms, malformed JSON, invalid relationships, folder cycles, over-limit galleries and unsafe URLs (`http`/`https` only, no embedded credentials). Sanitise HTML notes and HTML snapshots, validate MIME types and stored directories, never execute attachments or archive content. Archives are **not encrypted** in v1; the UI warns that archives may reveal saved interests, notes and files. SHA-256 detects accidental corruption, not authenticity.

Streaming export writes to the Origin Private File System when available (with memory fallback), hashing assets while writing and aborting if stored bytes no longer match their recorded digest. Import streams ZIP entries, buffers only JSON files, and stages original assets to OPFS (with memory fallback) rather than holding a multi-gigabyte archive in RAM. The export flow updates `metadata.lastBackupAt` for full archives.

## Versioning and interoperability

Archive schema version (`manifest.schemaVersion`), archive format version (`formatVersion`) and application version (`applicationVersion`) are independent. Future archive format versions and newer database schema versions are clearly rejected; older supported schemas can be imported.

JSON Schemas (JSON Schema draft 2020-12) for every JSON file are published in [`schemas/v1.0/`](schemas/v1.0/). They define field names, types, required fields, enums, canonical asset path patterns and checksum format; relationship, uniqueness, checksum and gallery cross-record rules are additionally enforced by the importer. A deterministic synthetic sample archive is checked in at `tests/fixtures/archive/sample-library.custodarium` and can be regenerated with `node scripts/archive/generate-sample-archive.mjs`; it contains two independent retailer records, nested folders, link, note, tag, specification, preferences and a tiny PNG plus synthetic PDF. Automated interoperability tests validate exports and the sample against all schemas, extract exported archives with independent `fflate` sync unzip and `bsdtar`, create/re-pack archives with `bsdtar` (including directory entries) and import them back losslessly.
