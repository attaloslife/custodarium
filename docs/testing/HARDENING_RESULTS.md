# Security, accessibility and performance hardening results - v0.9.5 / v1.0.0-beta.1 candidate

**Date:** 2026-12-28 (v0.9.5 hardening baseline 2026-12-26; headed, multi-GB, Chromium, release verification and failure-mode checks 2026-12-27; image-heavy responsive stress 2026-12-28; `v1.0.0-beta.1` release-candidate prep 2026-12-28)
**Status:** automated hardening checks, full-browser 10k/50k benchmarks, image-heavy responsive virtualization stress (Brave and Playwright Chromium), bounded 1,000-entry archive benchmarks (Brave and Chromium), headed Brave quota/durability/reclamation checks, headed idle CPU/network/memory-bound checks, accessibility-tree/contrast/reflow/reduced-motion/keyboard checks, headed 4.06 GiB archive round trips (Brave and Playwright Chromium), headed failure-mode/interrupted-write checks and release-package verification passed. `v1.0.0-beta.1` candidate (not published/tagged) adds beta version handling/verifier, 184 tests/23 files, beta-build Brave dashboard/capture/import e2e + a11y pass, privacy/store/legal-prep docs, generated third-party notices, 5 synthetic store screenshots and manual playbooks MV-01..MV-06. Remaining open gates are manual cross-OS/Firefox/real-user archive round trips, real-user photo data, branded Chrome manual/runtime validation, forced storage-eviction observation/real disk-full, live signed-in retailer verification, manual screen-reader/assistive-technology/zoom review, store-policy/consent/public-privacy-URL verification and account/legal/trademark/independent-audit gates. No new manifest permissions, database schema migrations, archive format/limit changes or remote code were added.

## Environment

- Windows (`win32` 10.0.26200 x64), Intel Xeon E3-1535M v6 @ 3.10 GHz, 8 logical CPUs, 68,511,793,152 bytes RAM, Node.js `v26.15.1` for the interactive runs; clean-checkout verification was run with portable Node.js `v22.24.0` / npm `10.9.9` matching `.nvmrc` (`22`), recorded below. Main production builds for the reproducible package hash were also re-run with Node `v22.24.0`.
- Brave/Chromium `Chrome/159.0.8154.59` (headed Brave build; `HeadlessChrome/159.0.0.0` user agent for headless runs), unpacked production Brave MV3 build (`dist/brave-mv3`).
- Chrome-channel build (`dist/chrome-mv3`): headed/headless archive benchmarks ran with Playwright's unbranded Chromium `147.0.7727.15` (executable under `%LOCALAPPDATA%\ms-playwright\chromium-1217\chrome-win64\chrome.exe`). Branded Google Chrome `159.0.8154.113` is installed, but Chrome branded builds ignore `--load-extension` (removed starting Chrome 137 and the feature opt-out removed later), so runtime loading of the unpacked extension in branded Chrome could not be automated and remains a manual/store validation gate. Both `chrome-mv3` and `brave-mv3` packaged artifacts were independently verified with `scripts/release/verify-package.mjs`.
- Synthetic fixtures only: no private retailer pages, credentials, cookies or real user archives were used.

## Security/privacy hardening

- **Static manifest/CSP/background guards (automated tests):**
  - Production manifest keeps only `unlimitedStorage`, `activeTab`, `scripting` and optional `http/https` host permissions; no `host_permissions`, content scripts, web-accessible resources, externally-connectable messaging, `declarativeNetRequest`, `webRequest`, `cookies`, `history`, `tabs`, `downloads` or `<all_urls>`.
  - Production CSP keeps `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, no `unsafe-inline`, no `unsafe-eval` and no development websocket/localhost allowances.
  - `src/entrypoints/background.ts` remains event-driven with only the `runtime.onMessage` quick-save listener; static guard tests reject timers/alarms/keepalive/webRequest/tab polling in that entrypoint and reject `eval`, `new Function`, `importScripts` and known analytics endpoints in the core capture/archive/snapshot modules.
- **Adversarial HTML/snapshot sanitisation tests:** added encoded/entity/whitespace `javascript:` URLs, protocol-relative and `data:` links, `ping`/`download`/`target`/`rel` attribute overrides, `<template>`, `<math>`, `<svg><foreignObject>`, `srcdoc`, `<base>`, `<meta>`, `<link>`, `<picture>/<source>/<img>`, `<video>/<audio>`, `<canvas>`, `<object>`, `<embed>`, `<form>/<input>/<button>`, `formaction`, inline styles, ids/classes/data attributes, event handlers, `details/ontoggle` and idempotence checks for both note and snapshot sanitizers.
- **Archive hardening coverage:** existing hostile ZIP/path/ZIP-bomb/checksum/foreign-key/transaction tests remain plus snapshot export sanitisation/re-hash/alias tests; multi-GB verification also added a central-directory-driven sequential production reader with bounded 1 MiB entry slices and one staging writer at a time (see below). The archive format, limits and security rules did not change.
- **Dependency audit:** `npm audit --omit=dev` reports **0 vulnerabilities** in production/runtime dependencies (`dexie 4.4.7`, `fflate 0.8.4`, `preact 11.3.0`). Full `npm audit` reports 9 advisories in dev/build tooling only (4 moderate, 5 high) via WXT/linkedom/htmlparser2/domutils/css-what/node-html-parser/vite-prerender-plugin/@preact/preset-vite; some have no upstream fix and are not bundled into the extension runtime. This is recorded as a tracked toolchain risk in `docs/security/SECURITY_REVIEW.md` rather than silently ignored; no runtime dependency was added or changed.
- **Accessibility audit (`scripts/hardening/a11y-brave.mjs`):** production pages audited via CDP `Accessibility.getFullAXTree` and browser-side checks: dashboard grid, product-detail overview/linked/notes/snapshot tabs, compare modal, archive modal, folder modal, import page, capture page and popup error page - **11 page states, 330 interactive controls, 0 issues** (no unnamed interactive controls/dialogs/images, no duplicate IDs, no unlabeled form controls; `lang="en"` present on every page). Additional automated checks in the same script:
  - **Colour contrast (light and dark colour schemes):** computed text/placeholder contrast on every page state, both `prefers-color-scheme: light` and `dark` - **0 issues** after fixing placeholder colour (`::placeholder` now uses `--text-muted` with `opacity: 1`) and introducing `--status-warning-text`/`--status-success-text`/`--status-danger-text` tokens (homepage/import status text previously used low-contrast orange). Contrast calculation approximates alpha/opacity compositing against resolved backgrounds.
  - **Reduced motion:** `Emulation.setEmulatedMedia` `prefers-reduced-motion: reduce` across dashboard/import/capture/popup confirmed animations/transitions/scroll-behavior are disabled (`global.css` rule covers `*`, `*::before`, `*::after`) - **0 violations**.
  - **Reflow/zoom:** 640 and 320 CSS px viewport widths across dashboard/import/capture/popup - **no horizontal document overflow and no unclipped offenders** after adding `max-width: 100vw` to popup body.
  - **Keyboard:** Tab focus visible on all sampled controls (3 px solid outline/inset focus), Enter opens product detail and moves focus inside, Enter opens Archives modal, focus trap cycles inside the modal, Escape closes it - **0 issues**. Existing e2e tests also verify dialog focus trapping, autofocus, Escape close and focus restore.
  - Manual screen-reader, zoom and assistive-technology walkthrough remains a human release task.
- **No credentials/cookies/telemetry/remote code:** manifest/permission register, CSP, source guards and existing capture/archive tests verify local-only data flows; no network request was added in v0.9.5.

## Full-browser dashboard benchmark (10k and 50k products)

Script: `scripts/hardening/benchmark-dashboard.mjs` (`node scripts/hardening/benchmark-dashboard.mjs` after `npm run build:brave`). Synthetic metadata products with one spec per second product, one note per 20th product and one folder membership per product; no images. Headless default viewport (762x434) intentionally exercised the narrow responsive layout. Re-run 2026-12-27 after the CSS/accessibility fixes:

| Measurement | 10,000 products | 50,000 products |
|---|---:|---:|
| Seed time (IndexedDB direct) | 4,277 ms | 30,817 ms |
| Dashboard reload -> ready (count rendered) | **851.5 ms** | **3,129.3 ms** |
| Rendered product cards (virtualised) | **6** | **6** |
| Targeted search (`needle drill`) | **22.2 ms** (1,000 results) | **52.3 ms** (5,000 results) |
| Broad search (`workshop product`, includes matching notes) | **19.5 ms** (9,500 results) | **50.7 ms** (47,500 results) |
| JS heap after load | 22.4 MB | 78.5 MB |
| Browser storage estimate usage | 12.3 MB | 25.0 MB |
| Reported quota / persisted | 2.00 GB / false | 2.00 GB / false |

- **Regression found and fixed during hardening:** in the `max-width: 820px` responsive layout `.library` used `height: auto`, which let the products results container grow to the full virtual-canvas height; the dashboard consequently rendered all 10,000/50,000 cards (10k load 5,668 ms, 50k load 28,829 ms, 10k/50k targeted searches 409 ms / 7,207 ms and broad searches timed out). The narrow-layout CSS now constrains `.products-view` with `flex: 0 0 65vh; height: 65vh`, restoring virtualisation (6 rendered cards) without changing desktop semantics.
- **Budget check:** 10k search target `<200 ms` met (22.2 ms targeted / 19.5 ms broad); 10k initial response target `<1 s` met (851.5 ms); 50k search remains well under 200 ms (52.3 / 50.7 ms) and full-browser 50k JS heap is below the 100 MB normal-dashboard target (78.5 MB total heap, not an incremental measurement). Headless `navigator.storage.estimate().quota` remains 2 GiB with `persisted() === false`; the headed Brave storage quota/durability/reclamation and whole-tree idle measurements are recorded in the sections below (forced eviction remains untested).

## Image-heavy responsive virtualization stress (Brave and Playwright Chromium)

Script: `scripts/hardening/benchmark-image-dashboard.mjs` (`node scripts/hardening/benchmark-image-dashboard.mjs` after `npm run build:brave`; for the Chrome-channel build `CHROME_PATH=<Playwright Chromium exe> node scripts/hardening/benchmark-image-dashboard.mjs --browser chrome` after `npm run build`). Headless production build in a fresh temporary profile; synthetic library: **2,000 products**, each with one decodable **960x720 JPEG original** and one precomputed **360x270 WebP thumbnail** (the saved-thumbnail path used by dashboard cards): **2,000 assets / 2,000 product-assets / 2,000 thumbnails**, **99,578,828 original bytes + 13,241,416 thumbnail bytes = 112,820,244 bytes (~107.6 MiB)**. The 2,000 image records are drawn from 32 generated image variants (1,593,087 original variant bytes, 211,860 thumbnail variant bytes). Run 2026-12-28 on the same Windows machine with Node `v26.15.1`.

- **Viewports exercised (reload each):** 1440x900 (4 grid columns), 1024x768 (2), 821x700 (2), 820x700 (3 narrow layout), 640x800 (2), 320x640 (1); each viewport also scrolled through 9 positions covering 0-100% including top/bottom endpoint checks.
- **Render virtualization:** rendered cards stayed bounded at **4-20 cards per viewport load** (visible cards 2-12) across the 157,000-628,000 px virtual canvases; **max 32 rendered cards / 16 visible cards** across scroll and resize sweeps; **max 455 total DOM nodes**.
- **Visible image decoding and overflow:** every visible card's image completed decode (`naturalWidth > 0`), with 0 broken/placeholder visible images at every scroll and resize checkpoint; horizontal document overflow was `false` at all widths including 320 px.
- **Blob object-URL lifetime:** monkeypatched `URL.createObjectURL`/`URL.revokeObjectURL` tracked active URLs across scroll, view-mode and resize transitions; active URLs never exceeded rendered card count (max **32**, matching 32 mounted cards) and URLs were revoked on unmount, with no growth over the stress run.
- **Search/table transitions:** `needle image` returned 200 products in **50.2 ms (Brave) / 30.2 ms (Chromium)**; 20 cards rendered, 12 visible, all 12 images loaded, and clearing search restored the full 2,000-product result set with 20 bounded cards (12 visible). Table mode rendered 17 rows (15 visible, all thumbnails loaded) on desktop and 10 rows (9 visible, all thumbnails loaded) at 320 px; the table bottom row was `Needle Image 0`. 2,000-row table scroll height was 92,000 px.
- **Live resize continuity:** resizing while scrolled at 50% through 1440→1024→820→640→320→640→820→1440 px kept virtualization active (7-32 rendered cards, 3-16 visible), loaded visible images, revoked/created bounded Blob URLs and left document overflow false at every step.
- **JS heap:** **3.6-3.9 MB** after load/stress (final 3.9 MB; IndexedDB Blobs are external to the renderer JS heap); no page exceptions or console errors were recorded.

| Viewport | Brave 159 load | Brave scroll median / max | Chromium 147 load | Chromium scroll median / max | Rendered cards (grid) | Virtual scroll height |
|---|---:|---:|---:|---:|---:|---:|
| 1440x900 | 330.7 ms | 111 / 134 ms | 389.8 ms | 108 / 141 ms | 20 (4 cols) | 157,000 px |
| 1024x768 | 500.0 ms | 35 / 204 ms | 543.3 ms | 78 / 206 ms | 8 (2 cols) | 314,000 px |
| 821x700 | 493.6 ms | 73 / 143 ms | 496.8 ms | 80 / 211 ms | 8 (2 cols) | 314,000 px |
| 820x700 (narrow) | 543.7 ms | 54 / 135 ms | 571.2 ms | 79 / 263 ms | 12 (3 cols) | 209,438 px |
| 640x800 | 539.2 ms | 39 / 226 ms | 531.2 ms | 79 / 197 ms | 8 (2 cols) | 314,000 px |
| 320x640 | 583.9 ms | 88 / 135 ms | 511.0 ms | 80 / 212 ms | 4 (1 col) | 628,000 px |

- **Method note:** scroll timing covers the scroll mutation, two animation frames, Preact virtual-window update and waiting for all newly visible thumbnail images to complete; it includes CDP polling overhead. Seed time was 4,325 ms (Brave) / 7,505 ms (Chromium).
- **Checks:** all **13/13** script checks passed in both browsers (`seedCountsMatch`, `allViewportLoadsVirtualized`, `allViewportVisibleImagesLoaded`, `allViewportNoHorizontalOverflow`, `allScrollStressBounded`, `allBlobObjectUrlsBounded`, `scrollEndpointOrdering`, `responsiveResizeVirtualized`, `responsiveResizeNoOverflow`, `searchWithImages`, `tableModeWithImages`, `noPageErrors`, `heapBounded`). No product code, manifest permission, schema migration or archive-format change was needed; the earlier narrow-layout CSS virtualization fix from the metadata benchmark already covered this image-heavy stress.
- **Limitations:** synthetic generated images (32 variants reused across unique asset records) are not real user photographs with varied codecs/EXIF/decoder pressure; this is one Windows machine and headless Chromium-family engines (Brave 159 and Playwright Chromium 147). Real photo libraries, macOS/Linux, Firefox and manual responsiveness review remain broader release evidence. Result JSONs: `%TEMP%\custodarium-hardening-e2e\hardening-image-dashboard-results.json` and `hardening-image-dashboard-chrome-results.json`.

## Bounded many-entry/incompressible-media archive benchmark

Script: `scripts/hardening/benchmark-archive.mjs` (`node scripts/hardening/benchmark-archive.mjs` after `npm run build:brave`; for the Chrome-channel build set `CHROME_PATH` to unbranded Chromium and pass `--browser chrome` after `npm run build`). Synthetic library: **1,000 products**, **1,000 unique random 64 KiB document assets** (65,536,000 bytes ~ 62.5 MiB incompressible media), seeded directly into IndexedDB; exported as a full archive through the real dashboard Archives UI and downloaded, validated in Node, then imported into a fresh profile through the real Archives UI. Re-run 2026-12-27 after the sequential production reader change:

| Measurement | Brave 159 (headless) | Playwright Chromium 147 (headless) |
|---|---:|---:|
| Archive file size | 65,951,592 bytes | 65,951,441 bytes |
| Archive entries | 1,014 (1,000 asset entries + JSON/manifest/README/checksums) | 1,014 |
| Seed time (IndexedDB direct) | 1,231 ms | 2,707 ms |
| Export time (UI -> result) | 5,416 ms | 6,075 ms |
| Export JS heap | 5.0 MB before -> **12.7 MB peak** -> 10.4 MB after | 6.3 MB before -> **12.7 MB peak** -> 3.4 MB after |
| Node validation (`unzipSync` + all SHA-256 checksums) | 262 ms, **0 mismatches** | 253 ms, **0 mismatches** |
| Import time (fresh profile, Merge) | 15,765 ms | 17,581 ms |
| Import JS heap | 2.7 MB before -> **20.4 MB peak** -> 3.6 MB after | 2.8 MB before -> **13.8 MB peak** -> 8.5 MB after |
| Post-import counts | 1,000 products, 1,000 assets, 1,000 product-assets; first asset 65,536 bytes, `application/pdf` | identical counts/size/MIME |
| Assertions | all passed (manifest counts, entry count, incompressible bytes, checksums, import status/counts) | all passed |

## Headed multi-GB archive round trip (Brave and Chromium)

Script: `scripts/hardening/benchmark-archive-multigb-brave.mjs` (`node scripts/hardening/benchmark-archive-multigb-brave.mjs` after `npm run build:brave`; for the Chrome-channel build `CHROME_PATH=<Playwright Chromium exe> node scripts/hardening/benchmark-archive-multigb-brave.mjs --browser chrome` after `npm run build`). Headed production build in a fresh temporary profile; synthetic library: **520 products**, each linked to one **8 MiB** random incompressible document asset = **4,362,076,160 bytes (~4.06 GiB)**. The full library was exported through the real dashboard Archives UI (OPFS streaming sink), downloaded, validated with a bounded-memory central-directory-driven Node range/stream checker (SHA-256 + exact sizes + `tar -tf` listing) and imported into a fresh headed profile through the real Archives UI.

| Measurement | Brave 159 (headed) | Playwright Chromium 147 (headed) |
|---|---:|---:|
| Seed time (IndexedDB direct) | 20,088 ms | 24,249 ms |
| Archive size | 4,362,294,818 bytes (>4 GiB) | 4,362,294,847 bytes (>4 GiB) |
| Entries / stored asset entries | 534 / 520 | 534 / 520 |
| Exact asset bytes / total uncompressed bytes | 4,362,076,160 / 4,362,814,362 | 4,362,076,160 / 4,362,814,362 |
| Export UI time | **163,480 ms** | **215,235 ms** |
| Download time | 16,632 ms | 21,954 ms |
| Node validation time | 15,616 ms, **0 mismatches** (533 checksum entries, 534 external listing entries) | 19,056 ms, **0 mismatches** (533 / 534) |
| Export JS heap | 4.9 MB before -> **8.9 MB peak** -> 5.2 MB after | 4.9 MB before -> **9.3 MB peak** -> 3.4 MB after |
| Import UI time (fresh profile, Merge) | **179,388 ms** | **210,292 ms** |
| Import JS heap | 2.7 MB before -> **7.3 MB peak** -> 4.2 MB after | 2.8 MB before -> **6.0 MB peak** -> 6.2 MB after |
| Post-import counts | 520 products, 520 assets, 520 product-assets; last asset 8,388,608 B, `application/pdf`, sampled prefix exact | identical |
| Assertions | **all 10 passed** | **all 10 passed** |

- **Reader fix found by this gate:** the previous production reader fed the whole archive through `fflate` streaming `Unzip` in small chunks and scanned all staging states per chunk; the first headed 4.06 GiB import did not finish in the sampled window. `src/archive/zip-reader.ts` now scans the central directory once and streams each entry's compressed range directly from the `Blob` in 1 MiB slices (inflating deflate with `fflate` `Inflate`), writes assets sequentially through one OPFS staging writer at a time, enforces declared/actual size and total limits, and hashes content while streaming. A 2.5 MiB incompressible document round-trip test was added (`tests/archive.test.ts`), bringing the suite to **182 tests**.
- **Validator note:** an initial independent Node validator using `fflate` streaming `Unzip` reported 20 false checksum mismatches and under-counted asset bytes on the >4 GiB archive. Direct central-directory range verification of the same archive showed 0 mismatches and exactly 4,362,076,160 asset bytes, and the fresh-browser import validated every checksum successfully. The benchmark validator now uses its own bounded central-directory-driven range/stream reader (plus external `bsdtar` listing and the browser's import checksum verification); `fflate` streaming `Unzip` is no longer used for >4 GiB validation.
- **Limitations:** synthetic random asset bytes are not valid PDFs (treated as opaque originals); results are from one Windows machine and a temporary OPFS-backed profile; JS heap peaks are renderer samples, not full PDF parser memory; archives remain unencrypted in v1; real-user multi-GB data, macOS/Linux, Firefox, branded Chrome runtime loading and manual store validation remain separate gates. Result JSONs: `%TEMP%\custodarium-hardening-e2e\hardening-archive-multigb-brave-results.json` and `hardening-archive-multigb-chrome-results.json` (the `chrome` run used Playwright Chromium 147, recorded in `environment.browser.executable`).

## Headed failure-mode / interrupted-write checks

Script: `scripts/hardening/headed-failure-brave.mjs` (`node scripts/hardening/headed-failure-brave.mjs` after `npm run build:brave`, final run with Node `v22.24.0`). Synthetic archive: **48 products x 2 MiB** random incompressible document assets = **100,663,296 asset bytes**, 100,684,859-byte `.custodarium` archive.

- **Interrupted import staging:** started a real dashboard import, confirmed OPFS staging had begun (2 staged entries / 983,040 bytes) with 0 database rows, then force-killed the browser process tree (`taskkill /T /F`). On restart in the same profile: no partial products/assets/links/folders/notes/specifications were committed (0 rows; dashboard showed the empty-library state), and the stale staging directory persisted with 4 entries / 5,242,880 bytes.
- **Cleanup on next import:** importing the 2-product sample archive then succeeded (`2 products added`) and removed the stale staging directory; OPFS root had 0 staging directories afterwards. Submitting an invalid/truncated archive (`Archive file is empty or truncated.`) left the 2/2/2 library unchanged and left no staging directory behind.
- **Interrupted export:** imported the 48-product archive, started a real full export, confirmed OPFS `.crswap` write was in progress (2,170,255 bytes) and force-killed the browser. On restart the library was intact (48 products/assets/links) and the stale export/swap files persisted (6,364,821-byte `.crswap` plus 0-byte target). The next export removed both stale files and completed a 100,686,857-byte download with only the new export file remaining.
- **Fix added:** `src/archive/opfs-locks.ts` adds Web Lock helpers; `src/archive/staging.ts` and `src/archive/download.ts` now hold a lock while a staging directory/export file is active and only delete stale unlocked entries on the next operation, avoiding deletion of another open tab's active files while cleaning up after crashes. Unit tests cover lock acquisition/release/availability (`tests/opfs-locks.test.ts`); total suite is **182 tests across 22 files**.
- **Checks:** all **9/9** assertions passed (`importInterruptedDuringStaging`, `crashRestartLeavesNoPartialRows`, `staleStagingPersistedAfterCrash`, `staleStagingCleanedOnNextImport`, `invalidArchiveLeavesLibraryAndStagingClean`, `exportInterruptedDuringWrite`, `exportCrashLeavesLibraryIntact`, `staleExportPersistedAfterCrash`, `staleExportCleanedOnNextExport`); run duration 20,725 ms. Result JSON: `%TEMP%\custodarium-hardening-e2e\headed-failure-results.json`.

**Limitations:** synthetic data; browser process kill is an abrupt crash simulation, not OS power loss/storage hardware failure; forced storage eviction and real disk-full conditions remain untested (destructive).

## Headed Brave storage quota, durability and reclamation

Script: `scripts/hardening/headed-storage-brave.mjs` (`node scripts/hardening/headed-storage-brave.mjs` after `npm run build:brave`). Headed Brave production build in a fresh temporary profile; synthetic data: **40 products**, each linked to one 64 MiB random incompressible IndexedDB Blob document (40 x 67,108,864 = **2,684,354,560 bytes ~ 2.5 GiB**, deliberately larger than the reported 2 GiB default extension-origin quota).

| Measurement | Result |
|---|---|
| `navigator.storage.estimate()` before write | quota 2,147,483,648 B, usage 159,839 B (IndexedDB 33,159 B) |
| `persisted()` / `persist()` | false / false (before and after write/restart) |
| Write 40 x 64 MiB blobs | **4,637 ms**, 0 errors, exact readback of first/last samples (64 MiB, `application/pdf`) |
| `estimate()` after write | usage **2,684,708,791 B** (IndexedDB 2,684,582,111 B) while reported quota stayed 2 GiB |
| Restart readback | 40 products / 40 assets / 40 product-assets; sample sizes and bytes exact; usage persisted |
| Delete records (120 rows) | **15 ms**; estimate immediately after delete still ~2.69 GB (browser has not compacted) |
| Restart after delete | 0 rows; estimate usage **423,679 B**; profile directory **19,134,652 B** (down from 2,699,291,202 B after write) |
| Checks | all 7 passed (`exceedsReportedQuota`, `estimateReflectsWrite`, `readbackExact`, `restartDurable`, `deleteRemovesRecords`, `estimateReclaimedAfterRestart`, `profileSizeReclaimedAfterRestart`) |

**Limitations:** eviction was **not** forced (intentionally filling the disk is destructive); the evidence shows `unlimitedStorage` allowed >2 GiB writes in a headed Brave profile despite the stale 2 GiB `estimate().quota` value, durability across restart, and full reclamation after delete+restart. `persisted()` remained false, so users still need backups and the UI's unencrypted/local-only warnings. Result JSON: `%TEMP%\custodarium-hardening-e2e\headed-storage-results.json`.

## Headed Brave idle CPU/network/memory bound

Script: `scripts/hardening/headed-idle-brave.mjs` with `scripts/feasibility/measure-idle.ps1` (`node scripts/hardening/headed-idle-brave.mjs` after `npm run build:brave`). Method: 5 paired trials per mode in alternating order. The extension profile loads the unpacked production Brave build in a fresh headed temporary profile without opening any extension page, waits until no `chrome-extension://` target remains (worker suspended, observed 30.4-30.7 s in 5/5 trials), settles 3 s, then samples the whole browser process tree for 10 s. Baseline is a fresh headed profile with identical flags, no extension, and an equivalent 33.5 s settling period. Processes are matched by root PID descendants plus exact temporary `--user-data-dir`; CPU/memory/network are sampled after the window (`measure-idle.ps1` records working set, private memory, process types and TCP connection owners).

| Measurement (5 trials each) | Baseline | Extension | Paired delta |
|---|---:|---:|---:|
| Mean working set | 553.2 MB | 560.2 MB | **+7.0 MB** |
| Median working set | 553.2 MB | 559.4 MB | **+6.5 MB** (range 2.9-11.6) |
| Mean private memory | 337.9 MB | 340.5 MB | **+2.6 MB** |
| Median private memory | 338.3 MB | 340.9 MB | **+2.6 MB** (range -0.5-6.5) |
| Mean CPU (whole tree, % of one core) | 1.781% | 2.156% | **+0.375%** (range -0.313-1.093) |
| Max established connections | 4 | 4 | - |
| Process profile | 8: browser 2, crashpad 1, GPU 1, renderer 2, utility 2 | identical | - |
| Remote endpoint /24 ranges | LAN, `199.232.81.0/24`, `3.174.255.0/24` | identical | - |

- All 5 checks passed: all workers suspended; no extra established network (identical process profile, all connection owners `browser`/`utility`, no new remote service range; individual Brave backend nodes rotate within `3.174.255.0/24` in both modes, and loopback sockets are excluded from the range comparison); paired CPU mean <1% and max trial delta <2% of one core; median private and working-set deltas <15 MB.
- **Limitations:** after MV3 worker suspension there is no separate extension process, so whole-tree memory delta is a measured bound including browser/GPU/renderer noise, not an isolated extension heap measurement. Absolute whole-tree CPU includes browser compositing/utility work (absolute extension mean above 1% here while paired delta is +0.375%). Single Windows machine/Brave build only; `navigator.storage.persist()`/`persisted()` remained false as recorded in the storage section. Result JSON: `%TEMP%\custodarium-hardening-e2e\headed-idle-results.json`.

## v1.0.0-beta.1 release-candidate verification (2026-12-28)

- **Version/package:** package/lock semver `1.0.0-beta.1`; Chromium manifest `version: "1.0.0"` + `version_name: "1.0.0-beta.1"`; `getAppVersion()` prefers `version_name`; `scripts/release/verify-package.mjs` asserts numeric base + exact prerelease `version_name`. Added `tests/extension.test.ts` (2 tests; **184 tests across 23 files**). No manifest permission, database schema migration, archive format/limit or remote-code change.
- **Build/package (portable Node `v22.24.0`/npm `10.9.9`):** `npm run verify` (typecheck, 184 tests/23 files, Chrome MV3 build), `npm run build:brave`, `npm run zip:brave`, `npm run zip` passed. Both `dist/custodarium-1.0.0-beta.1-brave.zip` and `dist/custodarium-1.0.0-beta.1-chrome.zip` are **28 entries, 206,253 bytes, 747,377 bytes uncompressed, SHA-256 `d791af6cea8a26b41514e98b09e203ad7acf7c6833f43239b432a703a61db618`**; both `verify-package.mjs` runs passed over the existing 0.9.5 permission/CSP/forbidden-source checks plus `version_name` assertion. Node `v26.15.1` build produced the same hash. `node scripts/release/generate-third-party-notices.mjs --check` passed.
- **Beta-build browser regression:** `node scripts/dashboard/e2e-brave.mjs`, `node scripts/capture/e2e-brave.mjs`, `node scripts/import/e2e-brave.mjs` and `node scripts/hardening/a11y-brave.mjs` all passed against the rebuilt beta `dist/brave-mv3` (popup displayed `v1.0.0-beta.1`; a11y 11 states/330 controls/0 issues; dashboard 47 assertions passed). `scripts/release/capture-store-screenshots.mjs` generated 5 synthetic 1280x800 PNGs in `docs/release/store-assets/` (12 demo products, procedurally drawn placeholder images, no external pages/data).
- **Clean Node 22 checkout reproduction:** fresh `git clone --no-hardlinks` of commit `3add6a9` (no local modifications; portable Node `v22.24.0`/npm `10.9.9`) passed `npm ci`, `npm run verify` (typecheck, **184 tests across 23 files**, Chrome MV3 build), `generate-third-party-notices.mjs --check`, `npm run build:brave`, `npm run zip:brave`, `npm run zip` and both `verify-package.mjs` runs; clean-clone Brave/Chrome zips matched the working-tree hash `d791af6cea8a26b41514e98b09e203ad7acf7c6833f43239b432a703a61db618` (28 entries, 206,253 bytes, 747,377 bytes uncompressed).

## Automated checks actually run

- `npm run typecheck` - passed.
- `npm test` - **184 tests passed across 23 files** for the `v1.0.0-beta.1` candidate (previous v0.9.5 baseline: 182 tests across 22 files; adversarial note/snapshot sanitisation tests, manifest/background guards, archive security/interop tests plus 2.5 MiB chunked-asset streaming round-trip, capture/dashboard/compare/revisit tests, added extension app-version `version_name` tests).
- `node scripts/hardening/a11y-brave.mjs` - passed (11 page states, 330 interactive controls, light/dark contrast 0 issues, reduced-motion 0 violations, 640/320 px reflow 0 issues, keyboard 0 issues).
- `node scripts/hardening/benchmark-dashboard.mjs` - passed functional checks/budgets for 10k and 50k; measurements above.
- `node scripts/hardening/benchmark-image-dashboard.mjs` - passed all 13/13 image-heavy responsive virtualization checks in headless Brave 159 (measurements above).
- `CHROME_PATH=<Playwright Chromium> node scripts/hardening/benchmark-image-dashboard.mjs --browser chrome` - passed all 13/13 checks in headless Playwright Chromium 147 (measurements above).
- `node scripts/hardening/benchmark-archive.mjs` - passed all assertions in headless Brave (measurements above).
- `CHROME_PATH=<Playwright Chromium> node scripts/hardening/benchmark-archive.mjs --browser chrome` - passed all assertions (measurements above).
- `node scripts/hardening/benchmark-archive-multigb-brave.mjs` - passed all 10 assertions in headed Brave (~4.06 GiB round trip; measurements above).
- `CHROME_PATH=<Playwright Chromium> node scripts/hardening/benchmark-archive-multigb-brave.mjs --browser chrome` - passed all 10 assertions in headed Playwright Chromium (measurements above).
- `node scripts/hardening/headed-storage-brave.mjs` - passed all 7 checks (measurements above).
- `node scripts/hardening/headed-idle-brave.mjs` - passed all 5 checks (measurements above).
- `node scripts/hardening/headed-failure-brave.mjs` - passed all 9/9 interrupted-import/interrupted-export/stale-cleanup checks (Node `v22.24.0`, measurements above).
- `node scripts/dashboard/e2e-brave.mjs`, `node scripts/capture/e2e-brave.mjs`, `node scripts/import/e2e-brave.mjs` - all passed against the rebuilt production Brave build after CSS/reader changes (archive merge/export/folder-import/replace/backup/invalid flows included in dashboard e2e); dashboard e2e and bounded archive benchmark re-run after the OPFS lock hardening passed.
- `npm run build` / `npm run build:brave` / `npm run zip` / `npm run zip:brave` - passed; `dist/custodarium-1.0.0-beta.1-brave.zip` and `dist/custodarium-1.0.0-beta.1-chrome.zip` produced (28 entries, 206,253 bytes, 747,377 bytes uncompressed, SHA-256 `d791af6cea8a26b41514e98b09e203ad7acf7c6833f43239b432a703a61db618`). Historical v0.9.5 zips: 206,222 bytes / SHA-256 `e8d1546eb64ff76424fcc02632d153cb701313b282bc80472503c0ae63f8b86b`.
- `node scripts/release/verify-package.mjs` (Brave and `--browser chrome`) - both **passed** for the 1.0.0-beta.1 candidate (`version` `1.0.0`, `version_name` `1.0.0-beta.1`, permissions only `unlimitedStorage`, `activeTab`, `scripting`, optional `http/https` hosts; no dev/feasibility files, source maps, remote scripts/eval/importScripts or analytics endpoints; same for historical 0.9.5 zips).
- `npm audit --omit=dev` - 0 runtime vulnerabilities; full audit 9 dev-toolchain advisories recorded in `docs/security/SECURITY_REVIEW.md`.

## Clean-checkout Node 22 reproducibility verification

- A fresh clone of commit `ae7a657` (no local modifications, no reused `node_modules`/`dist`) was created outside the working repository and run with portable Node `v22.24.0` / npm `10.9.9` from the committed `package-lock.json`:
  - `npm ci` succeeded (235 packages installed; `wxt prepare` postinstall passed); `npm audit` reported the same 9 dev-toolchain advisories (0 runtime advisories via `npm audit --omit=dev`).
  - `npm run verify` passed: typecheck, **182 tests across 22 files**, and default Chrome MV3 build.
  - `npm run build:brave` / `npm run zip:brave` / `npm run zip` passed; `node scripts/release/verify-package.mjs` and `node scripts/release/verify-package.mjs --browser chrome` both passed with the same artifact as the working tree: 28 entries, 206,222 bytes, 747,323 bytes uncompressed, SHA-256 `e8d1546eb64ff76424fcc02632d153cb701313b282bc80472503c0ae63f8b86b`.
  - `node scripts/hardening/headed-failure-brave.mjs` passed all 9/9 interrupted-import/export and stale-cleanup checks in the clean clone (Node `v22.24.0`, 20,947 ms).
  - **Reproducibility fix found during earlier clean checkout:** with Windows `core.autocrlf=true`, the first clean clone checked out CRLF HTML/SVG files and produced different built asset bytes/package hash (205,946 bytes / SHA `f4a865e1...`) despite identical LF content in Git. Added `.gitattributes` (`* text=auto eol=lf`, binary overrides for images/zip/archive) at commit `af94828`; the fresh clone at `ae7a657` checked out LF and reproduced the exact 206,222-byte / `e8d1546e...` package. (Before the `.gitattributes` fix, the earlier Node 26 working-tree build hash was `80133ad9...`; all artifacts passed the package verifier, and the final canonical hash is the LF/Node 22 one recorded above.)

## Remaining release gates (not closed by v0.9.5 automation)

- Headed Brave forced eviction observation (deliberately not forced; `persisted()` remains false), real disk-full conditions and isolated extension-heap measurement beyond the whole-tree idle bound above - issues #3/#5. Quota bypass, durability, reclamation, whole-tree idle CPU/network/memory-bound, bounded and headed multi-GB archive checks, interrupted-import/export failure checks and image-heavy responsive virtualization stress (Brave + Playwright Chromium) are measured above.
- Live signed-in/regional Amazon/AliExpress/eBay product/list verification and fallback documentation - issue #8; browser bookmark import remains deferred.
- Manual cross-OS (macOS/Linux) and Firefox `.custodarium` round trips; manual/runtime validation in branded Chrome (branded Chrome 159 ignores `--load-extension`; the Chrome-channel build was exercised with Playwright Chromium 147 and verified as a package) and real-user-data archive round trips - issue #4.
- Store-policy/consent-flow validation, public privacy-policy URL, store account submissions, manual screen-reader/assistive-technology/zoom walkthrough, final logo/font/trademark licensing, independent security audit and Brave/Chrome/Firefox/Turkish releases - issue #10; see `docs/release/RELEASE_CHECKLIST.md` and `docs/release/STORE_SUBMISSION.md`. GitHub private vulnerability reporting is enabled and documented in `SECURITY.md`.
- Dev-toolchain npm advisories (not runtime dependencies) tracked in `docs/security/SECURITY_REVIEW.md`.
