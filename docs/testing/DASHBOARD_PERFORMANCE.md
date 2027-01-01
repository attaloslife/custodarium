# Dashboard 10k-product performance check

**Date:** 2026-12-19 (image-heavy responsive stress added 2026-12-28)
**Environment:** Windows (`win32`), Node.js `v26.15.1`, Vitest single run (`tests/performance.test.ts`).

## Measured (helper-level, single run)

| Operation | Measured |
|---|---:|
| `buildSearchIndex` for 10,000 products (50 tags, 5,000 product-tag links, 2,000 notes, 10,000 specifications) | 35.7 ms |
| Targeted search (`needle drill`) + sort newest | 6.5 ms |
| Broad search (`workshop product`) + retailer filter + sort 10,000 items + virtual window calculation (`columns=4`, `scrollTop=31,400`, `viewportHeight=800`) | 17.5 ms |
| Virtualised rendered items at that scroll position | 28 |

These are within the preliminary 10k search target (<200 ms) at the **helper level**. The test uses generous CI-safe ceilings (500 ms) and logs timings with `npx vitest run tests/performance.test.ts --reporter=verbose`.

## v0.9.5 full-browser benchmark

Full-browser headless Brave results re-run 2026-12-27 (10k: load 851.5 ms, targeted search 22.2 ms, broad search 19.5 ms, 6 virtualised cards rendered, JS heap 22.4 MB; 50k: load 3,129.3 ms, targeted search 52.3 ms, broad search 50.7 ms, JS heap 78.5 MB with 6 rendered cards) are recorded in `docs/testing/HARDENING_RESULTS.md`. The benchmark also caught and fixed a narrow responsive-layout regression where `.library { height: auto }` let results expand to full content height and render every row; the mobile layout now constrains `.products-view` to `65vh` with explicit flex-basis so virtualisation works at all viewport sizes.

## Scope / limitations

- The original helper-level table above measures pure search-index, filtering, sorting and virtual-window helpers, not full browser IndexedDB read latency, DOM commit or image decoding time.
- Browser dashboard uses scroll virtualisation (only visible rows/cards are mounted) and cached thumbnails; the v0.9.5 10k/50k benchmark uses synthetic metadata-only products (no image decoding). Image-heavy responsive virtualization is measured separately by `scripts/hardening/benchmark-image-dashboard.mjs` (2026-12-28): 2,000 products with valid JPEG originals and precomputed WebP thumbnails across 1440/1024/821/820/640/320 px loads, scroll stress and live resize sweeps passed in Brave 159 and Playwright Chromium 147 (bounded 4-20 rendered cards per load, max 32 rendered/16 visible across scroll and resize sweeps, all visible images decoded, no horizontal overflow, bounded Blob URLs, 3.9 MB JS heap). That stress uses a synthetic 32-variant image pool. Real-library MV-02 automated harness `scripts/hardening/mv02-real-library.mjs` (2027-01-01) imported the owner's real 516-product/497-unique-image export (69.2 MB assets, 69.9 MB archive) into a fresh disposable profile and passed 19/19 checks in Brave 159 headless+headed and Playwright Chromium 147 headless: first usable grid 227.1-251.8 ms, all 12 visible images loaded in 352.5-462.5 ms, max 28 rendered/15 visible cards, 0 horizontal document overflow across 1440/1024/820/640/320 px and live resize, Blob URLs max 28, detail/lightbox/folder/compare/archive/search/table flows passed, idle heap 5.9-6.0 MB with delta 0 and renderer CPU 0.009-0.012% of one core; whole-tree idle bounds include browser/GPU/DevTools noise. The disposable profile has no cached thumbnails initially; owner acceptance/direct real-profile confirmation, cross-OS/Firefox/branded-Chrome visual review remain separate evidence. Details in `docs/testing/HARDENING_RESULTS.md`.
- Numbers vary by machine; re-run before making future performance claims.
