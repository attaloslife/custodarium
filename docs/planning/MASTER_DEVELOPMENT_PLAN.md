# Master Development Plan v1.0 — approved 2026-12-17
**Status: planning approved; automated implementation completed through v0.9.5 hardening (unreleased); headed quota/idle-RAM checks, live retailer verification, archive headed/cross-browser gates, store-policy validation and releases pending (see ROADMAP.md and GitHub issues).**

## Mission
An independent, offline-capable universal product preservation library for shops, manufacturers and engineering suppliers.

## Phases and planned milestones
| Phase | Version target | Definition |
|---|---|---|
| 00 Repository foundation | 0.0.1 | Licensed repo, docs, WXT/Preact/TS scaffold, CI, minimal installable Brave build |
| 01 Feasibility | 0.0.2 | Validate Blob/IndexedDB quota, ZIP64 incremental GB archives, authenticated collection access, permissions, idle resources |
| 02 Database | 0.1.0 | 14 versioned stores, migrations, CRUD, reference-safe assets, indexing |
| 03 Capture | 0.2.0 | Universal structured/DOM and manual capture, variants, images and docs |
| 04 Dashboard | 0.3.0 | Offline grid/table, nested folders, notes, tags, search, trash |
| 05 Amazon | 0.4.0 | Product, regional marketplace and list discovery adapter |
| 06 Bulk import | 0.5.0 | Preview, persistent queue, progress/pause/resume/cancel, failure report |
| 07 AliExpress/eBay | 0.6.0 | Dedicated tested adapters and list import |
| 08 Archive | 0.7.0 | Lossless full/partial .custodarium export, validate, merge/replace |
| 09 Compare | 0.8.0 | Linked independent products, offline comparison, combined rating (implemented unreleased) |
| 10 Updates/snapshots | 0.9.0 | Revisit diff approval and optional sanitised snapshot (implemented unreleased) |
| 11 Hardening | 0.9.5 | Security/privacy/accessibility/performance stress tests (automated hardening implemented unreleased; headed/manual gates, live retailer/archive checks and release-policy work remain release prerequisites) |
| 12 Brave beta/stable | 1.0.0 | Public Brave release with documents and policy validation |
| 13 Chrome | 1.1.0 | Chrome validation, migration tests |
| 14 Firefox and Turkish | 1.2.0 | Firefox compatibility, localisation |

Version numbers are **targets**, not commitments or release dates. Each milestone must meet verified acceptance conditions.

## Critical risks
Retailer DOM/API changes, account access limits, browser permissions, store review, quota and data eviction, ZIP64 streaming support, memory pressure, extension worker suspension, dangerous HTML/archive input, unlicensed font/logo, trademark availability and uncontrolled scope expansion. Prototype high-risk assumptions in phase 01.

## Definition of v1 complete
Brave; universal/manual capture; Amazon/AliExpress/eBay; robust local/offline product and original image/document preservation; one default/max three images; bulk imports; foldered searchable dashboard; notes/tags/favourites; compare/linked products; consent-based revisit updates; optional safe snapshots; entire portable library; security/privacy/performance tests and publicly accessible documentation.

## Governance
Issues with explicit acceptance criteria; measured performance, release test matrix and documented design changes. The specification is approved *intent*, not proof that any retailer/browser integration works.
