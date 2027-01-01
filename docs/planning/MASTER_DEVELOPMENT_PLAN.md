# Master Development Plan v1.0 — approved 2026-12-17
**Status: planning approved; automated implementation completed through v0.9.5 hardening and `v1.0.0-beta.1` release-candidate preparation (not published/tagged): beta versioning/verifier, checksummed Brave/Chrome candidate packages (current 2027-01-01 refreshed packages after live AliExpress extraction-failure fallback fix, lazy-loaded wishlist scroll scan (AliExpress and Amazon), early-stop fix, smoother bottom probing, Amazon lazy-list extension/end-of-list marker, dashboard storage footer wording clarification and configurable 1 GiB-default storage budget/archive setting: 28 entries / 212,343 bytes / 767,049 bytes uncompressed / SHA-256 `712b416df5062ee187775bac81b2675512d2c8594df22be24e0217871e08e56f`; earlier 2027-01-01 footer candidate 28 entries / 209,836 bytes / SHA-256 `42f18f513fe5c8c20274819284d49efa10e9c2c5c429baa2028a4b6b0e4323b1`; previous marker candidate 28 entries / 209,732 bytes / SHA-256 `f4a7c1d5...`; smoother-probe packages 28 entries / 209,426 bytes / SHA-256 `84240c4e...`; early-stop-fix packages 28 entries / 209,442 bytes / SHA-256 `14aa57a3...`; fallback-fix packages 28 entries / 207,895 bytes / SHA-256 `b1743aef...`; MV-01-era packages 28 entries / 207,859 bytes / SHA-256 `6ea0c6a698f0992bc6a18bf7aa7ff9ae37c671fd147a1770661bb33de561dabf`; pre-MV-01 baseline commit `3add6a9` was 206,253 bytes / `d791af6c...` and was reproduced from a clean Node 22 clone; MV-01 commit `96a0a0e` was also reproduced from a fresh clean Node 22 clone with identical MV-01-era hash), 208 tests/25 files including storage-budget coverage, beta-build e2e/a11y checks (11 states/213 controls/0 issues; updated import e2e 16/16), MV-01 assisted accessibility/keyboard/zoom/forced-colors walkthrough (173 checks/0 issues), MV-01 human Windows Narrator/keyboard/physical-200%-400%-zoom/all-four-contrast-themes/reduced-motion session (2026-12-29, project owner, scoped PASS), partial live AliExpress wishlist fallback evidence (2026-12-31, project owner self-reported; MV-04 remains open), bounded read-only AliExpress/Amazon lazy-loaded list scroll scan (unit/JSDOM synthetic coverage only; 41-item live follow-up fixed early stopping and owner reported the fixed AliExpress scan works live on 2027-01-01; smoother bottom probing added and owner reported it much better live on 2027-01-01; Amazon lazy-list live retest and scroll-restore/import confirmation pending), publishable privacy policy (public URL verified reachable logged-out HTTP 200), store submission packet, generated third-party notices, synthetic store screenshots, project-owned 440x280/1400x560 promo tiles, beta release notes and manual verification playbooks are prepared alongside the earlier v0.9.5 hardening/headed evidence (image-heavy responsive stress, headed storage/idle/failure-mode checks, headed 4.06 GiB Brave/Playwright Chromium archive round trips, accessibility checks and package verification); isolated extension-target heap/extension-process measurement passed 7/7 checks in empty/2-product states in headed Brave 159 and Playwright Chromium 147 on 2026-12-29. Remaining pending: forced eviction/real disk-full and large real-library memory, full live signed-in retailer verification (only partial AliExpress wishlist fallback evidence recorded 2026-12-31), manual cross-OS/Firefox/branded-Chrome/real-user archive round trips, real-photo-library review, store-policy/consent/public-privacy-URL verification, final legal/trademark sign-off, store accounts, independent audit and explicit publication/tagging (see ROADMAP.md, RELEASE_CHECKLIST.md and GitHub issues).**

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
| 11 Hardening | 0.9.5 | Security/privacy/accessibility/performance stress tests (automated hardening, image-heavy responsive virtualization stress in Brave/Chromium, headed storage/idle checks, headed multi-GB Brave/Chromium archive round trips, accessibility checks and package verification passed unreleased; forced eviction/manual cross-OS/Firefox/branded-Chrome/real-photo, live retailer and release-policy/account/legal gates remain) |
| 12 Brave beta/stable | 1.0.0 | `v1.0.0-beta.1` candidate prepared (not published/tagged); public Brave release requires manual/store-policy/account/legal gates and explicit publication |
| 13 Chrome | 1.1.0 | Chrome validation, migration tests |
| 14 Firefox and Turkish | 1.2.0 | Firefox compatibility, localisation |

Version numbers are **targets**, not commitments or release dates. Each milestone must meet verified acceptance conditions.

## Critical risks
Retailer DOM/API changes, account access limits, browser permissions, store review, quota and data eviction, ZIP64 streaming support, memory pressure, extension worker suspension, dangerous HTML/archive input, unlicensed font/logo, trademark availability and uncontrolled scope expansion. Prototype high-risk assumptions in phase 01.

## Definition of v1 complete
Brave; universal/manual capture; Amazon/AliExpress/eBay; robust local/offline product and original image/document preservation; one default/max three images; bulk imports; foldered searchable dashboard; notes/tags/favourites; compare/linked products; consent-based revisit updates; optional safe snapshots; entire portable library; security/privacy/performance tests and publicly accessible documentation.

## Governance
Issues with explicit acceptance criteria; measured performance, release test matrix and documented design changes. The specification is approved *intent*, not proof that any retailer/browser integration works.
