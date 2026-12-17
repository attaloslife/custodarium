# Custodarium Portable Archive Specification v1.0 — approved logical design
**Extension:** `.custodarium`; underlying standard ZIP/ZIP64. UTF-8 JSON records plus original native binary assets, SHA-256 integrity. Public format, readable without Custodarium. **Interoperability tests and ZIP64 feasibility pending.**

```text
MyLibrary.custodarium
├── manifest.json
├── README.txt
├── data/
│   ├── products.json
│   ├── specifications.json
│   ├── folders.json
│   ├── product_folders.json
│   ├── product_links.json
│   ├── product_assets.json
│   ├── notes.json
│   ├── tags.json
│   └── product_tags.json
├── assets/
│   ├── images/
│   ├── documents/
│   └── snapshots/
├── settings/preferences.json
└── integrity/checksums.json
```

**Manifest:** `format: "custodarium"`, `formatVersion: "1.0"`, `schemaVersion`, `applicationVersion`, `archiveId`, `libraryId`, `archiveType` (full/folders/products), `createdAt` ISO UTC, `application`, `publisher`, `encoding: "UTF-8"`, `contents` counts, `includesSettings`, `integrityAlgorithm: "SHA-256"`.

**Full export:** all products, metadata, specs, folder/product relationships, linked records, notes/tags, selected original images, docs, optional existing sanitised snapshots and non-sensitive preferences. **Exclude:** thumbnails (regenerate), temporary caches, import queues, permissions, cookies, credentials, diagnostics. Partial export must not leave broken links.

**Checksum format:** `integrity/checksums.json` has `algorithm: "SHA-256"` and map of canonical entry paths to lowercase hex digest of each *uncompressed* content entry (excluding checksums.json).

**Import modes:** Merge (default non-destructive), Replace (explicit confirmation + backup opportunity), Import into folder. Resolve record UUID, retailer+product+variation identity, identical asset SHA, folder and note conflicts; preserve independent retailer records.

**Security:** untrusted ZIP—strict canonical path and duplicate validation, schema and relationship checks, size/expansion limits, staged transactional import and rollback, no unsafe HTML/scripts. Checksums prove consistency, *not authenticity*. Archives unencrypted in v1: warn user.

**Performance:** incrementally stream ZIP/ZIP64; compress JSON/HTML/text; usually store already compressed original images/PDF unchanged; never hold multi-gigabyte archive in RAM. fflate's suitability is a feasibility question, not a proven fact. No artificial record/archive cap beyond actual browser/disk/security limits.

**Versioning:** archive schema, data schema and app versions independent. Older imports supported where feasible; unsupported future versions clearly rejected.

**Before interoperability claim:** implement JSON Schemas, canonical asset naming/path rules, synthetic sample archive and cross-tool roundtrip tests.
