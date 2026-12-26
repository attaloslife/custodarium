# Performance budgets and measured evidence

**Status:** preliminary targets plus measured evidence recorded through v0.9.5; some headed/manual targets remain unverified. See `docs/testing/HARDENING_RESULTS.md` for environments, scripts and detailed results.

| Metric | Proposed target | Measured status (2026-12-26) |
|---|---|---|
| CPU/network when idle | ~0% CPU, zero network requests | v0.0.2 headless prototype recorded ~0% CPU within noise and no extension network endpoints; no background timers/network added through v0.9.5; headed idle RAM attribution pending |
| Incremental idle RAM | <15 MB where feasible | **Unverified** — headed DevTools/task-manager attribution still required |
| Extension package | <5 MB where feasible | Met: `dist/custodarium-0.9.5-brave.zip` ≈ 207 kB (well below 5 MB) |
| Popup response | <200 ms | Not independently benchmarked with a headed popup gesture; fixture e2e flows complete quickly |
| Dashboard initial response | <1 s | 10k products: **817 ms** headless Brave full browser (synthetic metadata library); 50k: 2,785 ms |
| 10k product search | <200 ms | **20.7 ms** targeted / **18.6 ms** broad (helper-level 6.5 ms / 17.5 ms) |
| 50k product search (stress) | — | **62.8 ms** targeted / **41.1 ms** broad |
| Normal dashboard RAM | <100 MB | 10k JS heap 22.5 MB; 50k JS heap 78.8 MB after load (headless, total heap not incremental) |
| Default concurrent enrichments | 3 | Implemented constant and tests (`BulkImportRunner` concurrency 3) |
| Images per product | 1 default; user-selectable max 3 total | Implemented current single chosen image + legacy database max-three capacity |
| Archive throughput/memory | Bounded memory for large/many-entry archives | 1,000 entries / 65.5 MB incompressible media: export 5.3 s / 12.5 MB peak JS heap, import 13.2 s / 19.2 MB peak heap; headed multi-GB and cross-browser manual gates pending |

Reference environment: 4-core CPU, 8GB RAM, SSD, integrated graphics, ~20 tabs, Windows/Linux; benchmark 10,000 products and stress at 50,000. At 500KB/image, primary gallery alone costs ~5GB/10k and ~25GB/50k. Benchmark real quota, worker suspension, memory leaks, lazy loading and archive handling; never claim targets met before tests.

## Scripts

- `npx vitest run tests/performance.test.ts --reporter=verbose` — helper-level 10k search/filter/sort/virtual-window test.
- `node scripts/hardening/benchmark-dashboard.mjs` — full-browser 10k/50k dashboard benchmark (after `npm run build:brave`).
- `node scripts/hardening/benchmark-archive.mjs` — bounded many-entry/incompressible-media archive export/import benchmark.
- `node scripts/hardening/a11y-brave.mjs` — computed accessibility-tree audit.
