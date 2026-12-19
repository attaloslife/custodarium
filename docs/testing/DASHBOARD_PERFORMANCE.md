# Dashboard 10k-product performance check

**Date:** 2026-12-19
**Environment:** Windows (`win32`), Node.js `v26.15.1`, Vitest single run (`tests/performance.test.ts`).

## Measured (helper-level, single run)

| Operation | Measured |
|---|---:|
| `buildSearchIndex` for 10,000 products (50 tags, 5,000 product-tag links, 2,000 notes, 10,000 specifications) | 35.7 ms |
| Targeted search (`needle drill`) + sort newest | 6.5 ms |
| Broad search (`workshop product`) + retailer filter + sort 10,000 items + virtual window calculation (`columns=4`, `scrollTop=31,400`, `viewportHeight=800`) | 17.5 ms |
| Virtualised rendered items at that scroll position | 28 |

These are within the preliminary 10k search target (<200 ms) at the **helper level**. The test uses generous CI-safe ceilings (500 ms) and logs timings with `npx vitest run tests/performance.test.ts --reporter=verbose`.

## Scope / limitations

- Measures pure search-index, filtering, sorting and virtual-window helpers, not full browser IndexedDB read latency, DOM commit or image decoding time.
- Browser dashboard uses scroll virtualisation (only visible rows/cards are mounted) and cached thumbnails; a full browser 10k-product benchmark remains part of v0.9.5 hardening.
- Numbers vary by machine; re-run before making future performance claims.
