# Performance budgets — preliminary, **not yet measured**
| Metric | Proposed target |
|---|---|
| CPU/network when idle | ~0% CPU, zero network requests |
| Incremental idle RAM | <15 MB where feasible |
| Extension package | <5 MB where feasible |
| Popup response | <200 ms |
| Dashboard initial response | <1 s |
| 10k product search | <200 ms |
| Normal dashboard incremental RAM | <100 MB |
| Default concurrent enrichments | 3 |
| Images per product | 1 default; user-selectable max 3 total |
Reference: 4-core CPU, 8GB RAM, SSD, integrated graphics, ~20 tabs, Windows/Linux; benchmark 10,000 products and stress at 50,000. At 500KB/image, primary gallery alone costs ~5GB/10k and ~25GB/50k. Benchmark real quota, worker suspension, memory leaks, lazy loading and archive handling; never claim targets met before tests.
