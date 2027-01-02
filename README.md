# Custodarium

### Universal Product Library · by Attalos

**Preserve what you discover.**

Custodarium is an open-source browser extension project designed to help people preserve, organise and revisit products discovered across online marketplaces, manufacturer websites and specialist suppliers — independently of the websites where they were originally found.

**Local-first · Offline-capable · Privacy-focused · Portable · Lightweight**

| Project information | |
|---|---|
| Development status | Pre-release - `v1.0.0-beta.1` release candidate prepared (**not published/tagged**), incorporating v0.9.5 hardening/benchmarks plus consent-based revisit updates, optional sanitised static snapshots, offline product comparison/linking, portable `.custodarium` archives, Amazon/AliExpress/eBay adapters, universal/manual capture, bulk importer, offline dashboard and database engine (208 tests across 25 files; accessibility AX/contrast/reflow/reduced-motion/keyboard audit (11 states/213 controls/0 issues on 2027-01-01 after footer storage-limit selector) and MV-01 assisted accessibility/keyboard/zoom/forced-colors walkthrough 173 checks/0 issues plus MV-01 human Windows Narrator/keyboard/physical-200%-400%-zoom/contrast/reduced-motion session (2026-12-29, scoped PASS), full-browser 10k/50k benchmark, image-heavy responsive virtualization stress 13/13 in Brave + Playwright Chromium, bounded 1,000-entry/65.5 MB and headed 4.06 GiB archive benchmarks in Brave + Playwright Chromium, headed Brave storage/idle/failure-mode checks, isolated extension-target heap/extension-process checks 7/7 each in Brave 159 + Playwright Chromium 147 (empty/2-product states, 2026-12-29), e2e regressions, beta package verification, fresh Node 22 clean-clone reproduction at MV-01 commit `96a0a0e` (and earlier baseline `3add6a9`), public privacy URL reachability check and privacy/store/submission preparation (including 5 synthetic screenshots and 2 project-owned promo tiles) passed; both current beta zips 212,343 bytes / SHA-256 `712b416df5062ee187775bac81b2675512d2c8594df22be24e0217871e08e56f` (rebuilt 2027-01-01 after live AliExpress wishlist extraction-failure fallback fix, lazy-loaded wishlist scroll scan (AliExpress and Amazon), early-stop fix, smoother bottom probing, Amazon end-of-list marker, dashboard storage footer clarification and configurable 1 GiB-default storage budget/footer presets/enforcement/archive validation; previous 2027-01-01 footer candidate was 209,836 bytes / `42f18f51...` historical; owner reported fixed AliExpress scan/smoother probing live and multiple AliExpress/Amazon wishlists plus an eBay list working on 2027-01-01, with full product-page/cart/regional/optional matrix rows disclosed as limitations), MV-02 real-library evidences accepted as scoped PASS, MV-04 list imports scoped PASS, beta scoped to Windows 11 + Brave (MV-03 cross-OS/Firefox/branded Chrome deferred), MV-06 forced storage eviction/real disk-full recorded as accepted risk, not tested (owner 2027-01-02; configurable app storage budget added as a separate guardrail), large real-library memory, MV-05 store-policy/consent/privacy/legal/store submission, independent-audit gates and publication remain pending) |
| First target browser | Brave |
| Subsequent browsers | Chrome, Firefox |
| Licence | Apache License 2.0 |
| Initial language | English |
| Planned second language | Turkish |

> **Development notice:** Custodarium is in pre-release development. The `v1.0.0-beta.1` release candidate is packaged and documented (see [beta release notes](docs/release/RELEASE_NOTES_v1.0.0-beta.1.md), [store submission packet](docs/release/STORE_SUBMISSION.md) and [privacy policy](PRIVACY.md)) but is **not published, submitted or tagged yet**. The static public website (<https://attaloslife.github.io/custodarium/>) and rendered privacy page (<https://attaloslife.github.io/custodarium/privacy/>) are deployed via GitHub Pages (`docs/release/WEBSITE.md`); the site is HTML/CSS only with no JavaScript, analytics, trackers or remote assets and does not claim a store listing. It includes security/privacy/accessibility/performance hardening (208 tests, manifest/CSP/background guards, configurable 1 GiB-default storage budget with footer used-of-budget/presets and blocked writes/imports at the limit, accessibility AX/contrast/reflow/reduced-motion/keyboard audit plus MV-01 assisted accessibility/keyboard/zoom/forced-colors walkthrough and MV-01 human Windows Narrator/keyboard/physical-zoom/contrast/reduced-motion session passed 2026-12-29 for synthetic fixtures, full-browser 10k/50k benchmark, synthetic 2,000-image responsive stress in Brave + Playwright Chromium, bounded/headed 4.06 GiB archive benchmarks, headed Brave storage/idle/failure-mode checks), v0.9.0 revisit updates/snapshots, v0.8.0 comparison/linking, v0.7.0 portable `.custodarium` archives, Amazon/AliExpress/eBay adapters, bulk importer, universal/manual capture, local original storage and offline dashboard. The beta is scoped to **Windows 11 + Brave**; MV-01/MV-02 scoped PASS and MV-04 list-import evidence are recorded, while MV-03 cross-OS/Firefox/branded Chrome is deferred. Remaining explicit release gates are tracked in the [release checklist](docs/release/RELEASE_CHECKLIST.md) and [manual verification playbooks](docs/release/MANUAL_VERIFICATION.md): MV-05 store-policy/consent/privacy/legal review and store account submission (automated pre-check 42/42 passed 2027-01-02; static public website and rendered privacy page live at <https://attaloslife.github.io/custodarium/> and <https://attaloslife.github.io/custodarium/privacy/> with `check-site.mjs` 34/34 checks and logged-out HTTP 200/content match verified), MV-06 forced-eviction/real disk-full recorded as accepted risk, not tested (owner 2027-01-02; configurable app storage budget added as a separate guardrail) and large real-library memory, remaining full live retailer matrix rows, final legal/trademark sign-off, independent security audit and publication. Branded Chrome 159 ignores `--load-extension`; the Chrome-channel build was exercised in Playwright Chromium 147 and package-verified. There is no store release.

## Table of contents

- [Why Custodarium?](#why-custodarium)
- [How it will work](#how-it-will-work)
- [Planned features](#planned-features)
- [Retailer and browser support](#retailer-and-browser-support)
- [Portable product library](#portable-product-library)
- [Privacy and security](#privacy-and-security)
- [Performance philosophy](#performance-philosophy)
- [Technical architecture](#technical-architecture)
- [Development roadmap](#development-roadmap)
- [Getting started](#getting-started)
- [Project documentation](#project-documentation)
- [Contributing](#contributing)
- [Licence](#licence)

## Why Custodarium?

Online shopping and product research often leave useful information scattered across browser bookmarks, shopping carts, wishlists and saved-for-later lists. Each retailer maintains its own collection, and a bookmark alone cannot preserve a listing that has been removed or changed.

Custodarium aims to solve this problem by creating a personal product library that belongs to the user rather than to a retailer.

Instead of saving only a link, Custodarium is designed to preserve the product's actual information, selected original-quality images, technical specifications and accessible supporting documents. Users will be able to organise everything in one place, access it offline and transfer their entire library to another computer or supported browser.

The project is intended for everyday shoppers, makers, engineers, researchers, hobbyists and anyone who regularly discovers products or components they may want to revisit later.

## How it will work

1. **Discover:** Visit a product page on a marketplace, manufacturer's website or specialist supplier.
2. **Capture:** Use the browser toolbar to save the selected product variation. Choose Quick Save or Advanced Save to review the captured information.
3. **Preserve:** Download the product's primary image and selected supporting files into local storage, together with structured product information.
4. **Organise:** Assign the product to one or more folders, add personal notes, or mark it as a favourite.
5. **Revisit:** Search and compare saved products, even without an internet connection or after the original listing disappears.
6. **Transfer:** Export the entire library or a selected collection and import it into another supported browser or computer.

An existing shopping collection can also be imported in bulk, without manually opening every individual product.

## Planned features

### Product capture and preservation

- One-click Quick Save and configurable Advanced Save.
- Dedicated retailer adapters, universal product extraction and manual capture fallback.
- Product name, description, brand, manufacturer, model, part number, SKU and other available identifiers.
- Technical specifications, dimensions, weight, compatibility and selected variation attributes.
- Original source URL, retailer, seller, price, currency, shipping costs and availability when accessible.
- Aggregate product rating and review/rating counts, without storing individual reviews.
- Capture date, completeness indicators and actionable errors when information cannot be retrieved.

Only the selected variation is archived. Different variations and listings from different retailers remain independent records. Missing information is never invented.

### Original images and supporting documents

Custodarium prioritises preservation while keeping storage and resource use under control.

| Content | Planned behaviour |
|---|---|
| Primary product image | Download one original-quality image by default |
| Thumbnail image | User chooses one thumbnail per product in the current UI |
| Gallery limit | Legacy maximum three images per product retained in database |
| Thumbnails | Generated locally for efficient browsing |
| Datasheets, manuals and technical drawings | Stored as separate accessible attachments |
| Personal attachments | Supported separately from the gallery |
| Static page snapshot | Optional inert sanitised HTML snapshot; off by default (v0.9.0) |
| Videos | Not included |

Original image files will not be subjected to additional lossy compression. Identical binary assets will be deduplicated using SHA-256, without merging unrelated product records.

### Bulk import

The planned bulk importer will consolidate accessible existing shopping collections:

- Wishlists and shopping carts.
- Saved-for-later lists and watchlists.
- Browser bookmarks and lists of product URLs.

Users will be able to preview discovered products, select items, choose a destination folder and review duplicates. A persistent import queue will support progress reporting, pause, resume, cancellation, retry and partial-success reports.

Retailer access will be read-only and use the user's existing authorised browser session. Custodarium will not modify carts or wishlists, place orders, collect passwords or bypass access restrictions. Support for individual collection types depends on retailer and browser feasibility.

### Personal library and organisation

The main library will open in a dedicated browser tab, with grid and table views, a hierarchical folder sidebar and searchable product details.

Users will be able to create their own folder structure, place products in multiple folders without duplicating their data, mark favourites, maintain rich-text notes, filter and sort records, and move unwanted products to Trash before permanent deletion.

For example:

```text
My Product Library
├── Tools
│   ├── Measuring Instruments
│   └── Workshop Equipment
├── Product Ideas
├── Gadgets
├── Electronics
│   ├── Components
│   └── Development Boards
└── Mechanical Components
```

Search, organisation, notes, saved images, documents and product comparison are intended to remain available offline.

### Product comparison and linked listings

Products from different retailers remain separate, preserving their individual prices, sellers, specifications and capture dates. Users can manually link equivalent products from the product-detail **Linked** tab and compare them side by side from the dashboard multi-select bar (**Compare**) or the **Compare linked products** button.

The offline comparison dialog highlights differing and missing technical specifications, compares price, shipping and totals only within the same original currency (no conversion, and no invented total when price or shipping is missing), and shows a transparently sourced combined rating. Ratings are normalized to a 5-star scale and weighted only by valid positive rating counts; review counts are displayed but never used as weights. Missing, zero or invalid populations are disclosed, potential overlap is flagged when records share a retailer, seller, source URL or rating source, and seller feedback is never mixed with product ratings. No individual reviews are stored.

Automatic currency conversion and automatic equivalent-product discovery are outside the first release.

### User-controlled updates and snapshots

When a user opens the popup on a page for a product that is already archived, Custodarium performs a lightweight local check and, when revisit notices are enabled, presents only the accessible differences it found. The user can choose **Update All**, **Review Changes** (select individual fields/specification changes), **Keep Original** or **Dismiss**. Saved information is never silently overwritten: missing candidate fields never clear known data, existing specifications not present on the revisited page are retained, and personal notes, folders, tags, links and previously downloaded original assets are never modified or deleted. Approved updates record `lastVerifiedAt` and run transactionally. There is no background price/stock polling or unattended retailer access.

Optional static snapshots are stored as separate inert, sanitised HTML assets (default off). Scripts, styles, forms, images, media, embedded objects, event handlers, unsafe links and remote loads are stripped; snapshot HTML is sanitised when captured, displayed, exported and imported. Snapshots can be requested per capture or via the product-detail **Snapshot** tab, where stored snapshots can be previewed, downloaded or removed individually. Revisit updates never delete existing snapshots.

Automatic background price and availability tracking is reserved for future versions.

## Retailer and browser support

### Initial dedicated retailer integrations

| Retailer | Capture target | Collection import target | Verification status |
|---|---|---|---|
| Amazon | Product details, selected variant, ASIN, specifications, ratings | Wishlist, cart, Saved for Later | Implemented; manual product-page smoke passed, regional/list matrix pending |
| AliExpress | Product details, selected variant, seller and pricing | Wishlist, cart | Implemented with synthetic fixtures; live pages pending |
| eBay | Listing details, selected variant, condition and seller | Watchlist, cart | Implemented with synthetic fixtures; live pages pending |

Live regional domains, authenticated collection access and available fields must be tested before compatibility claims are made.

A universal extraction engine and manual capture fallback will also target other shops, manufacturers and industrial suppliers, even when no dedicated adapter exists.

### Future dedicated retailer integrations

| Category | Candidates |
|---|---|
| General and specialist marketplaces | Temu, Etsy, Banggood |
| Regional marketplaces | Skroutz, Trendyol, Hepsiburada |
| Wholesale and industrial suppliers | Alibaba, McMaster-Carr, MISUMI |
| Electronics and engineering suppliers | DigiKey, Mouser, RS Components, Farnell, Conrad |

The initial three adapters and fourteen future candidates form a modular expansion roadmap, not a guarantee of retailer compatibility.

### Browser roadmap

| Browser | Target | Status |
|---|---|---|
| Brave | v1.0.0 | Planned first stable release |
| Chrome | v1.1.0 | Planned official compatibility validation; Chrome-channel MV3 build/package verified and bounded/headed archive benchmarks passed in Playwright Chromium 147 (branded Chrome 159 manual/store validation pending) |
| Firefox | v1.2.0 | Planned cross-browser port |

## Portable product library

Custodarium is built around user ownership and an open archive format. A library can be exported from the dashboard **Archives** dialog into a single standard file:

```text
MyProductLibrary.custodarium
```

The archive uses a standard ZIP/ZIP64 container with UTF-8 JSON records and original binary assets. Its contents include product information, specifications, images, documents, existing sanitised snapshots, folders, notes, tags, relationships, non-sensitive preferences and SHA-256 integrity checks. Generated thumbnails, caches, import queues, permissions, cookies, credentials and diagnostics are excluded.

Export options include the entire library, selected folders and selected products without broken links. Import modes include non-destructive merge (default), import into folder and explicitly confirmed replacement with a full-backup opportunity. HTML notes/snapshots are sanitised again on import and hostile archives are validated and staged transactionally before any database change.

The format is public and readable independently of Custodarium, without an Attalos account or proprietary server; JSON Schemas, a synthetic sample archive and cross-tool round-trip tests are included. Archives are **unencrypted** in v1 and checksums detect corruption, not authenticity. Multi-gigabyte streaming uses OPFS where available; headed 4.06 GiB synthetic round trips passed in Brave 159 and Playwright Chromium 147 on Windows (bounded renderer heap, 0 checksum mismatches), while manual cross-OS/Firefox/branded-Chrome runtime and real-user multi-GB round trips remain release gates.

See the [portable archive specification](docs/archive-format/SPECIFICATION.md) and [archive safety](docs/security/ARCHIVE_SECURITY.md).

## Privacy and security

Privacy is a core design requirement rather than an optional mode.

- No mandatory account, registration, backend or cloud storage.
- No telemetry, advertising, affiliate-link rewriting or automatic analytics.
- No collection of passwords, cookies, payment details or general browsing history.
- Minimal browser permissions and user-authorised retailer access.
- No continuous background retailer polling in v1.
- Sanitised rich text and static snapshots, strict content security policy and validated archive imports.

Local browser storage is not equivalent to encrypted storage. Exported archives are unencrypted in v1, and removing the extension or browser profile may delete local data. Users should maintain backups via the dashboard Archives dialog.

Read the [privacy policy](PRIVACY.md), [security policy](SECURITY.md) and [threat model](docs/security/THREAT_MODEL.md).

## Performance philosophy

Custodarium should be a useful browser tool without becoming a resource-intensive application. The architecture prioritises event-driven background operation, lazy loading, efficient local database queries, virtualised product lists, thumbnails, binary deduplication and bounded concurrent downloads.

| Metric | Preliminary engineering target |
|---|---:|
| Idle CPU usage | Approximately 0% |
| Idle network requests | 0 |
| Incremental idle RAM | Under 15 MB where feasible |
| Extension package size | Under 5 MB where feasible |
| Popup response | Under 200 ms |
| Dashboard initial response | Under 1 second |
| Search across 10,000 products | Under 200 ms |
| Normal dashboard incremental RAM | Under 100 MB |
| Default concurrent product retrievals | 3 |

These are unmeasured engineering targets, not benchmark results. Testing will use a reference 4-core, 8 GB RAM system, a 10,000-product standard library and a 50,000-product stress library. No artificial product-count limit is planned, although browser quotas and available disk space still apply.

See [performance requirements](docs/testing/PERFORMANCE_REQUIREMENTS.md).

## Technical architecture

| Component | Approved technology |
|---|---|
| Language | TypeScript |
| Extension framework | WXT |
| UI | Preact |
| Build system | Vite |
| Styling | Native CSS |
| Local database | IndexedDB with Dexie |
| Archive processing | fflate 0.8.4 streaming with strict ZIP/ZIP64 scanner |
| Integrity | SHA-256 via Web Crypto |
| Image processing | Native browser APIs |
| Localisation | JSON translation files |
| Unit testing | Vitest |
| Browser testing | Playwright, subject to browser compatibility |
| Continuous integration | GitHub Actions |

The architecture separates browser entrypoints, product extraction, retailer adapters, storage, media, archive processing, search and UI. The approved logical database design contains fourteen initial object stores. The extension will use an event-driven Manifest V3 architecture for Chromium, with browser-specific adaptations where necessary.

See the [technical architecture](docs/architecture/TECHNICAL_ARCHITECTURE.md) and [database schema](docs/architecture/DATABASE_SCHEMA.md).

## Development roadmap

Last updated 2027-01-02 - `v1.0.0-beta.1` release candidate prepared/refreshed (not published/tagged) and scoped to Windows 11 + Brave, with docs/store packet/notices/screenshots/2 project-owned promo tiles/beta packaging (store screenshots refreshed 2027-01-02 after the storage-budget footer UI; automated MV-05 consent-flow/policy smoke added and 42/42 checks passed, MV-05 owner/legal/store review and submission still open; static public website and rendered privacy page deployed via GitHub Pages at <https://attaloslife.github.io/custodarium/> and <https://attaloslife.github.io/custodarium/privacy/>, `check-site.mjs` 34/34 checks passed), 208 tests/25 files, the live AliExpress wishlist extraction-failure fallback fix, bounded read-only AliExpress/Amazon lazy-loaded wishlist scroll scan, its early-stop fix and smoother bottom probing after a 41-item live follow-up report, Amazon end-of-list marker handling, clarified dashboard storage footer counts (`linked files, unique files, thumbnails` with SHA-256 sharing tooltip after a 516-product/497-unique-file report) and configurable 1 GiB-default storage budget (footer presets/used-of-budget/80%/95%/limit warnings, blocked writes/imports, archive preference validation), MV-02 scoped PASS and owner-reported multiple AliExpress/Amazon wishlists/eBay list imports (full product-page/cart/regional/optional matrix rows remain limitations); candidate zips 212,343 bytes / SHA-256 `712b416df5062ee187775bac81b2675512d2c8594df22be24e0217871e08e56f` (previous `42f18f51...` historical); v0.9.5 automation and headed verification (image-heavy responsive virtualization stress in Brave + Playwright Chromium, headed Brave storage/idle checks, headed 4.06 GiB Brave + Playwright Chromium archive round trips, failure-mode checks, isolated extension-target heap/extension-process checks 7/7 in Brave + Playwright Chromium on empty/2-product states, accessibility checks, MV-01 human Windows Narrator/keyboard/physical-200%-400%-zoom/all-four-contrast-themes/reduced-motion session for synthetic fixtures and release-package verification) passed; MV-06 forced storage eviction/real disk-full recorded as accepted risk, not tested (owner 2027-01-02; observation not performed; configurable app storage budget added as a separate guardrail); large real-library memory, remaining full live retailer matrix rows (MV-04 list imports recorded as scoped PASS from owner reports), MV-03 cross-OS/Firefox/branded-Chrome archive round trips (deferred for this Windows 11 + Brave beta), store-policy/consent/privacy/legal/store account submission (MV-05; automated pre-check 42/42 passed 2027-01-02 and public privacy URL logged-out HTTP 200/raw content matched, but owner/legal review and store submission remain open), final legal/trademark sign-off, independent audit and publication remain pending.

| Target version | Milestone | Status |
|---|---|---|
| v0.0.1 | Repository and minimal Brave extension foundation | Implemented (unreleased) |
| v0.0.2 | Technical feasibility prototypes | Results recorded; headed quota bypass/durability/reclamation and whole-tree idle CPU/network/memory bound measured 2026-12-27; isolated extension-target heap/extension-process measurement measured 2026-12-29 (Brave + Playwright Chromium, empty/2-product states); forced eviction/real disk-full accepted risk, not tested (MV-06 owner decision 2027-01-02) and large real-library memory pending |
| v0.1.0 | Core database engine | Implemented (unreleased) |
| v0.2.0 | Universal product capture | Implemented (unreleased) |
| v0.3.0 | Library dashboard | Implemented (unreleased) |
| v0.4.0 | Amazon integration | Implemented with fixture tests + manual live smoke; regional matrix pending |
| v0.5.0 | Bulk import engine | Implemented with fixture tests + Brave e2e; live list checks pending; bookmarks deferred |
| v0.6.0 | AliExpress and eBay integrations | Implemented with synthetic fixture tests; live regional/authenticated checks pending |
| v0.7.0 | Portable archive system | Implemented with schemas, sample archive, security and cross-tool tests; user-reported manual full export/import restored products and folders; headed 4.06 GiB round trips passed in Brave 159 and Playwright Chromium 147 on 2026-12-27 with 0 checksum mismatches and bounded heap (unreleased; manual cross-OS/Firefox/branded-Chrome runtime and real-user multi-GB round trips pending) |
| v0.8.0 | Product comparison and linking | Implemented with unit tests and headless Brave dashboard e2e (unreleased; side-by-side specs/price/shipping, normalized weighted ratings/disclosures; no new permissions or schema migrations) |
| v0.9.0 | Product updates and optional snapshots | Implemented with unit tests and headless Brave capture/dashboard e2e (unreleased; consent-based revisit diff/apply, protected data, inert sanitised HTML snapshots off by default; no new permissions or schema migrations) |
| v0.9.5 | Security and performance hardening | Hardening implemented and verified (unreleased): adversarial tests (182 tests), manifest/CSP/background guards, accessibility AX/contrast/reflow/reduced-motion/keyboard audit (0 issues), full-browser 10k/50k benchmark (10k load 851.5 ms/search 22.2/19.5 ms), image-heavy responsive virtualization stress (2,000 image products across 1440-320 px, scroll/resize/search/table; 13/13 checks in Brave + Playwright Chromium), bounded 1,000-entry/65.5 MB and headed 4.06 GiB archive benchmarks in Brave + Playwright Chromium, headed Brave storage/idle checks, headed failure-mode/interrupted-write checks (9/9), release-package verifier, responsive virtualisation fix; forced eviction/real disk-full accepted risk, not tested (MV-06, 2027-01-02), real-user photo responsiveness, live retailer matrix, manual screen-reader/cross-OS/Firefox/branded-Chrome archive gate, store-policy/public-privacy-URL/account/legal/audit and releases remain pending |
| v1.0.0-beta | Public Brave beta | `v1.0.0-beta.1` release candidate prepared (not published/tagged): package semver/manifest `version_name` handling, checksummed Brave/Chrome zips and verifier, privacy policy, store submission packet, third-party notices, synthetic store screenshots, release notes and manual playbooks; human/external gates and explicit publication approval pending |
| v1.0.0 | First stable Brave release | Pending |
| v1.1.0 | Official Chrome support | Pending (Chrome-channel MV3 build/package verified and benchmarked in Playwright Chromium 147; branded Chrome 159 manual/store validation remains) |
| v1.2.0 | Firefox support and Turkish localisation | Pending |

Versions are proposed milestones rather than fixed release dates. Each milestone must meet its acceptance criteria before release.

### Beyond v1

Future development may include automatic price and stock tracking, price history and alerts, alternative retailer discovery, advanced comparisons, optional currency conversion, encrypted archives, scheduled backups, optional synchronisation, shared collections, AI-assisted organisation and additional languages.

These features must preserve the project's local-first, lightweight and privacy-focused principles and will not delay the first stable release.

See the [master development plan](docs/planning/MASTER_DEVELOPMENT_PLAN.md), [roadmap](docs/planning/ROADMAP.md) and [development issues](../../issues).

## Getting started

### For users

There is no store release yet. The prepared `v1.0.0-beta.1` candidate/current source build can capture a product from a universal product page or supported retailer page (Quick Save or Advanced Save), import product lists/pasted URLs, choose a saved thumbnail, store metadata, chosen original-quality images and separate documents locally in the browser, browse and organise them offline in the library dashboard, review and approve revisit differences on already-archived pages, optionally save inert sanitised snapshots, compare selected or manually linked records offline, and export/import portable `.custodarium` archives. See the [beta release notes](docs/release/RELEASE_NOTES_v1.0.0-beta.1.md) and follow the repository's development issues and releases for publication progress.

### For developers

Requirements: Node.js 22 or newer (see `.nvmrc`) and npm. Dependencies are locked with `package-lock.json`.

```bash
git clone https://github.com/attaloslife/custodarium.git
cd custodarium
npm ci
npm run typecheck
npm test
npm run build:brave
```

The Brave MV3 build is written to `dist/brave-mv3`. To load it, open `brave://extensions`, enable Developer mode, choose **Load unpacked** and select `dist/brave-mv3`. Reload the extension after rebuilding. Open a product page, click the Custodarium toolbar icon, review the preview and use **Quick Save** or **Advanced Save**; saving media prompts only for the selected media origins. `npm run build` produces the Chrome MV3 build in `dist/chrome-mv3`, and `npm run dev:brave` starts the WXT development server. `npm run verify` runs typechecking, unit tests and the default build.

Smoke tests (Windows with Brave, after `npm run build:brave`): `node scripts/capture/e2e-brave.mjs`, `node scripts/dashboard/e2e-brave.mjs`, `node scripts/import/e2e-brave.mjs`. Hardening checks (after `npm run build:brave`): `node scripts/hardening/a11y-brave.mjs`, `node scripts/hardening/benchmark-dashboard.mjs`, `node scripts/hardening/benchmark-image-dashboard.mjs`, `node scripts/hardening/benchmark-archive.mjs`. The internal feasibility lab page is development-only and excluded from production builds; feasibility prototype runners are documented in `docs/testing/FEASIBILITY_RESULTS.md` and hardening results in `docs/testing/HARDENING_RESULTS.md`.

GitHub Actions runs typechecking, unit tests and the Brave build on pushes to `main` and pull requests; the build is uploaded as the `custodarium-brave-mv3` artifact.

## Project documentation

| Document | Purpose |
|---|---|
| [Master development plan](docs/planning/MASTER_DEVELOPMENT_PLAN.md) | Scope, milestones and project risks |
| [Functional requirements](docs/planning/FUNCTIONAL_REQUIREMENTS.md) | Approved product behaviour |
| [Roadmap](docs/planning/ROADMAP.md) | Release sequence and future features |
| [UX specification](docs/design/UX_SPECIFICATION.md) | Interface and interaction design |
| [Technical architecture](docs/architecture/TECHNICAL_ARCHITECTURE.md) | Technology and module structure |
| [Database schema](docs/architecture/DATABASE_SCHEMA.md) | Local data model |
| [Retailer adapters](docs/architecture/RETAILER_ADAPTERS.md) | Capture and bulk import architecture |
| [Archive specification](docs/archive-format/SPECIFICATION.md) | Portable library format |
| [Threat model](docs/security/THREAT_MODEL.md) | Security and privacy controls |
| [Permissions](docs/security/PERMISSIONS.md) | Proposed browser permission model |
| [Data handling](docs/security/DATA_HANDLING.md) | Local data lifecycle |
| [Archive security](docs/security/ARCHIVE_SECURITY.md) | Safe import requirements |
| [Performance requirements](docs/testing/PERFORMANCE_REQUIREMENTS.md) | Resource budgets |
| [Feasibility results](docs/testing/FEASIBILITY_RESULTS.md) | v0.0.2 prototype measurements and findings |
| [Capture results](docs/testing/CAPTURE_RESULTS.md) | v0.2.0 capture checks and limitations |
| [Dashboard results](docs/testing/DASHBOARD_RESULTS.md) | v0.3.0+ dashboard checks and limitations |
| [Dashboard performance](docs/testing/DASHBOARD_PERFORMANCE.md) | Focused 10k-product helper performance check |
| [Amazon results](docs/testing/AMAZON_RESULTS.md) | v0.4.0 Amazon adapter checks and limitations |
| [Bulk import results](docs/testing/BULK_IMPORT_RESULTS.md) | v0.5.0 bulk importer checks and limitations |
| [AliExpress/eBay results](docs/testing/ALIEXPRESS_EBAY_RESULTS.md) | v0.6.0 AliExpress/eBay adapter checks and limitations |
| [Archive results](docs/testing/ARCHIVE_RESULTS.md) | v0.7.0 portable archive checks, interoperability and limitations |
| [Compare results](docs/testing/COMPARE_RESULTS.md) | v0.8.0 comparison/linking checks, rating disclosures and limitations |
| [Revisit/snapshot results](docs/testing/REVISIT_RESULTS.md) | v0.9.0 revisit diff/apply checks, snapshot sanitisation and limitations |
| [Hardening results](docs/testing/HARDENING_RESULTS.md) | v0.9.5 security/accessibility/performance/archive audit results and remaining gates |
| [Security review](docs/security/SECURITY_REVIEW.md) | v0.9.5 internal pre-release security/privacy review and dependency audit |
| [Release checklist](docs/release/RELEASE_CHECKLIST.md) | Beta release build, store-policy and manual verification gates |
| [Beta release notes](docs/release/RELEASE_NOTES_v1.0.0-beta.1.md) | Prepared `v1.0.0-beta.1` notes, checksums, limitations and install guidance |
| [Store submission packet](docs/release/STORE_SUBMISSION.md) | Listing fields, permission justifications, privacy/data-use answers and screenshot references |
| [Public website](docs/release/WEBSITE.md) | Static HTML/CSS landing page and rendered privacy page (`site/`), GitHub Pages deployment and local-only verification |
| [Manual verification playbooks](docs/release/MANUAL_VERIFICATION.md) | Human/external release gates MV-01..MV-06 (accessibility, real photo library, cross-OS/archive, live retailers, store policy, eviction) |
| [Asset licensing review](docs/release/ASSET_LICENSING.md) | Branding/font/asset provenance and remaining legal/trademark sign-off gates |
| [Privacy policy](PRIVACY.md) | Publishable local-first privacy policy and data-handling summary |
| [Third-party notices](THIRD_PARTY_NOTICES.md) | Generated dependency licences (runtime full texts + dev/build tooling) |
| [Archive JSON Schemas](docs/archive-format/schemas/v1.0/) | Normative draft 2020-12 schemas for v1.0 archive JSON files |
| [Acceptance criteria](docs/testing/ACCEPTANCE_CRITERIA.md) | Testing and release gates |
| [Decision log](docs/decisions/DECISION_LOG.md) | Approved design decisions |
| [AGENTS.md](AGENTS.md) | Instructions for coding agents |

## Contributing

Custodarium is intended to be a community-driven open-source project. Contributions to browser compatibility, retailer adapters, accessibility, translations, performance, documentation and testing are welcome.

Before making substantial changes, review the approved specifications and open an issue describing the proposed behaviour and acceptance criteria. Use synthetic or sanitised test fixtures, never private shopping data or retailer credentials.

Read [CONTRIBUTING.md](CONTRIBUTING.md), the [code of conduct](CODE_OF_CONDUCT.md) and [security reporting policy](SECURITY.md).

## Licence

Custodarium is licensed under the [Apache License 2.0](LICENSE). Third-party dependencies and branding assets are subject to their respective licences; see [third-party notices](THIRD_PARTY_NOTICES.md).

Final logo assets, font distribution rights and trademark clearance remain outstanding.

---

**Custodarium by Attalos**  
*Preserve what you discover.*
