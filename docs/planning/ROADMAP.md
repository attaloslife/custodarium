# Roadmap

**Last updated:** 2026-12-26 - implementation completed through v0.8.0 (unreleased); live retailer verification, archive headed/cross-browser gates, updates/snapshots and hardening/release remain pending.

| Milestone | Target version | Status |
|---|---|---|
| Foundation | v0.0.1 | Implemented (unreleased) |
| Feasibility | v0.0.2 | Prototype results recorded 2026-12-19; headed quota/eviction and idle RAM attribution pending |
| Local data engine | v0.1.0 | Implemented (unreleased) |
| Universal/manual capture | v0.2.0 | Implemented (unreleased; popup/Advanced Save, single chosen thumbnail, destination folders, specifications, documents) |
| Library dashboard | v0.3.0 | Implemented (unreleased; grid/table, cached thumbnails, header thumbnail lightbox, storage visibility, explicit multi-folder detail; Tags UI and separate Gallery tab removed per owner) |
| Amazon | v0.4.0 | Implemented; fixture tests + user-reported manual live smoke passed 2026-12-19; Additional-details review script-noise cleanup 2026-12-21; full regional matrix pending |
| Bulk importer | v0.5.0 | Implemented with fixture tests + headless Brave fixture e2e; one chosen image per item, thumbnail chooser, create-folder, source-tab background fetch; live Amazon list/signed-in checks pending; bookmarks deferred |
| AliExpress/eBay | v0.6.0 | Implemented with synthetic fixture tests and integrated capture/list flows; AliExpress list/rating/optional full-details and eBay product/watchlist/cart flows; live regional/authenticated checks pending |
| Archive interoperability | v0.7.0 | Implemented (unreleased; full/partial export, merge/folder/replace import, JSON Schemas, synthetic sample archive, security and fflate/bsdtar round-trip tests; user-reported manual full export/import restored products and folders 2026-12-26; headed multi-GB and cross-browser/OS manual round trips pending) |
| Compare/link | v0.8.0 | Implemented (unreleased; manual links retained, compare selected/linked records side by side, same-original-currency price/shipping/total, 5-star normalized weighted ratings with source/exclusion/overlap disclosures, spec difference highlights; no new permissions or schema migrations) |
| Approved revisit updates/snapshots | v0.9.0 | Pending |
| Security/performance | v0.9.5 | Pending (helper-level 10k benchmark recorded; full-browser 10k/50k and headed quota checks pending) |
| Brave stable | v1.0.0 | Pending |
| Chrome | v1.1.0 | Pending |
| Firefox/Turkish | v1.2.0 | Pending |

## Completed through v0.8.0 (2026-12-26)

- **Capture:** universal/manual capture with Quick Save and Advanced Save, extracted-field preview, popup thumbnail chooser with previous/next arrows, Advanced Save left-side **Possible thumbnails** panel (one chosen thumbnail; no per-thumbnail Remove buttons), separate documents, destination folder selector + inline New folder, and single-image save behavior.
- **Library dashboard:** offline grid/table views with cached thumbnails, nested folders, system collections, search/filter/sort, sanitised notes, linked records, Trash/restore/delete-all, exact local library size + browser-reported storage footer and orphan cleanup. Product-detail header shows the saved Blob thumbnail with a click-to-enlarge lightbox; the separate Gallery tab and all Tags UI were removed at the project owner's request while legacy data/stores remain compatible.
- **Retailers and import:** Amazon, AliExpress and eBay adapters with regional host detection, product extraction, list discovery, registry integration and synthetic fixture tests; Amazon additional-details review script noise stripped and Customer Reviews rows converted to rating/count fallback; bulk importer with preview/dedup, pasted URLs, Saved-for-Later grouping, persistent queue, retries/pause/resume/cancel/partial report, list-card fallback, ratings merge and one chosen image per imported item.
- **Portable archives (v0.7.0):** dashboard **Archives** dialog for full/folder/product export and merge/import-into-folder/replace import; lossless original bytes, links, notes/tags, specifications, folders and non-sensitive preferences; canonical asset paths and SHA-256 checksums; strict ZIP/ZIP64 security scanner; OPFS streaming/staging with memory fallback; re-sanitisation of HTML notes/snapshots; transactional rollback and conflict resolution; 13 draft 2020-12 JSON Schemas; independent synthetic sample archive; `fflate` and `bsdtar` cross-tool round-trip tests; archive security/results documentation. No new manifest permissions or database migrations.
- **Compare/link (v0.8.0):** dashboard multi-select **Compare** (enabled for 2+ selected products) and product-detail Linked tab **Compare linked products**; side-by-side archived records with thumbnails and difference/missing spec highlights; decimal-safe original-currency price/shipping/total comparison (no currency conversion; totals only when price and shipping share a currency; missing data never treated as zero); 5-star normalized rating panel that weights only valid positive `ratingCount` values, never uses `reviewCount` as weight, discloses sources, excluded populations and potential overlap, never mixes seller feedback and stores no reviews. No new manifest permissions, background work, network requests, archive format changes or database schema migrations.
- **Verification:** 163 tests pass across 18 files (11 new comparison tests); capture, dashboard (now including compare flows from multi-select and Linked tab plus archive modal/export/import/replace/invalid-file flows) and import headless Brave fixture e2e suites pass; `dist/custodarium-0.8.0-brave.zip` produced; user-reported manual full library export/re-import restored all products in their folders (2026-12-26). No live compatibility claim is made for AliExpress/eBay; Amazon live coverage is a user-reported manual smoke plus synthetic tests, not a complete regional matrix.
- **Tracking:** GitHub #2 (scaffold), #6 (database) and #7 (capture/dashboard) are closed; #3 (storage/scale feasibility), #4 (ZIP64/archive), #5 (permissions/authenticated access/MV3), #8 (retailer live verification/bulk import follow-ups), #9 (archive/compare/updates), #10 (hardening/release) and #11 (post-v1 backlog) remain open with updated status notes.

### Known open verification gates
- Live signed-in/regional verification and documented compatibility/fallbacks for Amazon, AliExpress and eBay (issue #8); browser bookmark import deferred.
- Headed Brave quota/eviction and idle RAM verification; full-browser 10k and 50k scalability benchmarks (issues #3/#5/#10).
- Portable archive headed multi-GB browser round trips and manual cross-browser/OS round trips (archives are unencrypted; checksums prove consistency, not authenticity) (issues #4/#9); approved revisit updates/snapshots (issue #9); store-policy validation and Brave/Chrome/Firefox releases (issue #10).

### Approved future dedicated retailer backlog (14)
Temu, Etsy, Alibaba, Banggood, Skroutz, Trendyol, Hepsiburada, DigiKey, Mouser, RS Components, Farnell, McMaster-Carr, MISUMI, Conrad. Three initial adapters plus 14 future = 17 potential dedicated adapters. Additional retailers are not v1 blockers.

### Further future features
Price/availability tracking/history/alerts, alternative seller matching, advanced comparison, optional currency conversion, archive encryption and local password, scheduled/incremental backups, side panel, optional synchronisation/cloud backup/shared collections, AI identification/categorisation/review analysis, multilingual UI.
