# Performance budgets and measured evidence

**Status:** preliminary targets plus measured evidence recorded through v0.9.5 hardening and the prepared `v1.0.0-beta.1` release candidate (not published), including image-heavy responsive virtualization stress in Brave and Playwright Chromium, headed storage/idle checks, bounded and headed multi-GB archive round trips in Brave and Playwright Chromium, accessibility checks and release-package verification; manual/OS/Firefox/branded-Chrome, real user photo libraries and store gates remain unverified. See `docs/testing/HARDENING_RESULTS.md` for environments, scripts and detailed results.

| Metric | Proposed target | Measured status (2026-12-28) |
|---|---|---|
| CPU/network when idle | ~0% CPU, zero network requests | **Headed Brave, 5 paired 10 s trials:** worker suspended 5/5 (~30.4-30.7 s), identical 8-process profile, no extra remote service ranges, max 4 connections both modes, paired whole-tree CPU **+0.375%** of one core mean (max trial +1.093%; absolute tree includes browser GPU/utility noise); no background timers/network added |
| Incremental idle RAM | <15 MB where feasible | **Headed Brave bound met:** 5 paired 10 s trials, median delta **+6.5 MB working set / +2.6 MB private memory** (range 2.9-11.6 / -0.5-6.5); whole-tree bound, not isolated extension heap (no extension process remains after suspension) |
| Extension package | <5 MB where feasible | Met: `v1.0.0-beta.1` candidate `dist/custodarium-1.0.0-beta.1-brave.zip` and `...-chrome.zip` each 207,859 bytes / 28 entries (~208 kB; well below 5 MB), SHA-256 `6ea0c6a698f0992bc6a18bf7aa7ff9ae37c671fd147a1770661bb33de561dabf` (rebuilt after MV-01 accessibility fixes; initial beta-prep `3add6a9` was 206,253 bytes / `d791af6c...`; historical v0.9.5 zips: 206,222 bytes / SHA-256 `e8d1546eb64ff76424fcc02632d153cb701313b282bc80472503c0ae63f8b86b`) |
| Popup response | <200 ms | Not independently benchmarked with a headed popup gesture; fixture e2e flows complete quickly |
| Dashboard initial response | <1 s | 10k products: **851.5 ms** headless Brave full browser (synthetic metadata library); 50k: 3,129.3 ms |
| 10k product search | <200 ms | **22.2 ms** targeted / **19.5 ms** broad |
| 50k product search (stress) | - | **52.3 ms** targeted / **50.7 ms** broad |
| Normal dashboard RAM | <100 MB | 10k JS heap 22.4 MB; 50k JS heap 78.5 MB after load (headless, total heap not incremental) |
| Image-heavy responsive virtualization | Bounded DOM, decoded visible images, no layout overflow across desktop/narrow/mobile and live resize | **2,000 products x 1 image** (2,000 valid JPEG originals 99,578,828 B + 2,000 precomputed WebP thumbnails 13,241,416 B; synthetic 32-variant pool) in **Brave 159 + Playwright Chromium 147**: 1440/1024/821/820/640/320 px loads 330.7-583.9 ms Brave / 389.8-571.2 ms Chromium, 4-20 rendered cards per load (max 32 rendered / 16 visible across scroll and resize sweeps), max 455 DOM nodes, all visible images decoded, 0 horizontal document overflow, Blob object URLs bounded to mounted cards (max 32), final JS heap 3.9 MB, search 50.2/30.2 ms. Real user photos/cross-OS/Firefox remain broader manual evidence |
| Default concurrent enrichments | 3 | Implemented constant and tests (`BulkImportRunner` concurrency 3) |
| Images per product | 1 default; user-selectable max 3 total | Implemented current single chosen image + legacy database max-three capacity |
| Archive throughput/memory | Bounded memory for large/many-entry archives | **Bounded 1,000-entry / 65.5 MB incompressible media:** Brave export 5.4 s / 12.7 MB peak JS heap, import 15.8 s / 20.4 MB peak heap; Playwright Chromium export 6.1 s / 12.7 MB peak, import 17.6 s / 13.8 MB peak; 0 checksum mismatches. **Headed 4.06 GiB / 520-asset round trip:** Brave export 163.5 s / 8.9 MB peak heap, import 179.4 s / 7.3 MB peak heap; Playwright Chromium export 215.2 s / 9.3 MB peak, import 210.3 s / 6.0 MB peak; 0 mismatches, exact 4,362,076,160 asset bytes. Headed failure-mode checks: 9/9 (interrupted import/export, stale OPFS cleanup, invalid archive, 48 x 2 MiB synthetic archive). Manual cross-OS/Firefox/branded-Chrome runtime and real-user data remain pending |

Reference environment: 4-core CPU, 8GB RAM, SSD, integrated graphics, ~20 tabs, Windows/Linux; benchmark 10,000 products and stress at 50,000. At 500KB/image, primary gallery alone costs ~5GB/10k and ~25GB/50k. Benchmark real quota, worker suspension, memory leaks, lazy loading and archive handling; never claim targets met before tests.

## Scripts

- `npx vitest run tests/performance.test.ts --reporter=verbose` - helper-level 10k search/filter/sort/virtual-window test.
- `node scripts/hardening/benchmark-dashboard.mjs` - full-browser 10k/50k dashboard benchmark (after `npm run build:brave`).
- `node scripts/hardening/benchmark-image-dashboard.mjs` - image-heavy responsive virtualization stress (2,000 image products; Brave default; `--browser chrome` with `CHROME_PATH` pointing to unbranded Chromium after `npm run build`).
- `node scripts/hardening/benchmark-archive.mjs` - bounded many-entry/incompressible-media archive export/import benchmark (Brave default; `--browser chrome` with `CHROME_PATH` pointing to unbranded Chromium/Chrome-for-Testing).
- `node scripts/hardening/a11y-brave.mjs` - computed accessibility-tree audit plus light/dark contrast, reduced-motion, 640/320 px reflow and keyboard checks.
- `node scripts/hardening/headed-storage-brave.mjs` - headed Brave quota bypass (40 x 64 MiB = 2.5 GiB), restart durability and delete/restart reclamation checks.
- `node scripts/hardening/headed-idle-brave.mjs` - 5-trial headed Brave vs no-extension idle CPU/network/memory-bound measurement (`scripts/feasibility/measure-idle.ps1`).
- `node scripts/hardening/benchmark-archive-multigb-brave.mjs` - headed ~4 GiB incompressible archive round trip (Brave default; `--browser chrome` with `CHROME_PATH` pointing to unbranded Chromium; branded Chrome 159 ignores `--load-extension`).
- `node scripts/hardening/headed-failure-brave.mjs` - headed failure-mode checks: interrupted import staging, stale OPFS staging/export cleanup, invalid archive and export recovery checks (`docs/testing/HARDENING_RESULTS.md`).
