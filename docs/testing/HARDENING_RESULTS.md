# Security, accessibility and performance hardening results - v0.9.5

**Date:** 2026-12-26
**Status:** automated hardening checks, full-browser 10k/50k benchmarks, bounded many-entry/incompressible archive benchmark and accessibility-tree audit passed; headed quota/eviction/idle-RAM attribution, manual cross-browser/OS archive round trips, live retailer matrix and store-policy/release gates remain open. No new manifest permissions or database schema migrations were added.

## Environment

- Windows (`win32` 10.0.26200 x64), Intel Xeon E3-1535M v6 @ 3.10 GHz, 8 logical CPUs, ~68.5 GB RAM, Node.js `v26.15.1`.
- Brave/Chromium `Chrome/159.0.8154.59` (HeadlessChrome user agent), unpacked production Brave MV3 build.
- Synthetic fixtures only: no private retailer pages, credentials, cookies or real user archives were used.

## Security/privacy hardening

- **Static manifest/CSP/background guards (automated tests):**
  - Production manifest keeps only `unlimitedStorage`, `activeTab`, `scripting` and optional `http/https` host permissions; no `host_permissions`, content scripts, web-accessible resources, externally-connectable messaging, `declarativeNetRequest`, `webRequest`, `cookies`, `history`, `tabs`, `downloads` or `<all_urls>`.
  - Production CSP keeps `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, no `unsafe-inline`, no `unsafe-eval` and no development websocket/localhost allowances.
  - `src/entrypoints/background.ts` remains event-driven with only the `runtime.onMessage` quick-save listener; static guard tests reject timers/alarms/keepalive/webRequest/tab polling in that entrypoint and reject `eval`, `new Function`, `importScripts` and known analytics endpoints in the core capture/archive/snapshot modules.
- **Adversarial HTML/snapshot sanitisation tests:** added encoded/entity/whitespace `javascript:` URLs, protocol-relative and `data:` links, `ping`/`download`/`target`/`rel` attribute overrides, `<template>`, `<math>`, `<svg><foreignObject>`, `srcdoc`, `<base>`, `<meta>`, `<link>`, `<picture>/<source>/<img>`, `<video>/<audio>`, `<canvas>`, `<object>`, `<embed>`, `<form>/<input>/<button>`, `formaction`, inline styles, ids/classes/data attributes, event handlers, `details/ontoggle` and idempotence checks for both note and snapshot sanitizers.
- **Archive hardening coverage:** existing hostile ZIP/path/ZIP-bomb/checksum/foreign-key/transaction tests remain plus snapshot export sanitisation/re-hash/alias tests; no archive format or security-regression changes were needed.
- **Dependency audit:** `npm audit --omit=dev` reports **0 vulnerabilities** in production/runtime dependencies (`dexie 4.4.7`, `fflate 0.8.4`, `preact 11.3.0`). Full `npm audit` reports 9 advisories in dev/build tooling only (4 moderate, 5 high) via WXT/linkedom/htmlparser2/domutils/css-what/node-html-parser/vite-prerender-plugin/@preact/preset-vite; some have no upstream fix and are not bundled into the extension runtime. This is recorded as a tracked toolchain risk in `docs/security/SECURITY_REVIEW.md` rather than silently ignored; no runtime dependency was added or changed.
- **Accessibility-tree audit (`scripts/hardening/a11y-brave.mjs`):** production pages audited via CDP `Accessibility.getFullAXTree`: dashboard grid, product-detail overview/linked/notes/snapshot tabs, compare modal, archive modal, folder modal, import page, capture page and popup error page — **11 page states, 330 interactive controls, 0 issues** (no unnamed interactive controls/dialogs/images, no duplicate IDs, no unlabeled form controls; `lang="en"` present on every page). Existing e2e tests also verify dialog focus trapping, Escape close and focus restore; CSS provides `:focus-visible` outlines and `prefers-reduced-motion` handling. Manual screen-reader/zoom/colour-contrast review remains a release task.
- **No credentials/cookies/telemetry/remote code:** manifest/permission register, CSP, source guards and existing capture/archive tests verify local-only data flows; no network request was added in v0.9.5.

## Full-browser dashboard benchmark (10k and 50k products)

Script: `scripts/hardening/benchmark-dashboard.mjs` (`node scripts/hardening/benchmark-dashboard.mjs` after `npm run build:brave`). Synthetic metadata products with one spec per second product, one note per 20th product and one folder membership per product; no images. Headless default viewport (762×434) intentionally exercised the narrow responsive layout.

| Measurement | 10,000 products | 50,000 products |
|---|---:|---:|
| Seed time (IndexedDB direct) | 4,453 ms | 27,814 ms |
| Dashboard reload → ready (count rendered) | **817 ms** | **2,785 ms** |
| Rendered product cards (virtualised) | **6** | **6** |
| Targeted search (`needle drill`) | **20.7 ms** (1,000 results) | **62.8 ms** (5,000 results) |
| Broad search (`workshop product`, includes matching notes) | **18.6 ms** (9,500 results) | **41.1 ms** (47,500 results) |
| JS heap after load | 22.5 MB | 78.8 MB |
| Browser storage estimate usage | 12.3 MB | 24.3 MB |
| Reported quota / persisted | 2.00 GB / false | 2.00 GB / false |

- **Regression found and fixed during hardening:** in the `max-width: 820px` responsive layout `.library` used `height: auto`, which let the products results container grow to the full virtual-canvas height; the dashboard consequently rendered all 10,000/50,000 cards (10k load 5,668 ms, 50k load 28,829 ms, 10k/50k targeted searches 409 ms / 7,207 ms and broad searches timed out). The narrow-layout CSS now constrains `.products-view` with `flex: 0 0 65vh; height: 65vh`, restoring virtualisation (6 rendered cards) without changing desktop semantics.
- **Budget check:** 10k search target `<200 ms` met (20.7 ms targeted / 18.6 ms broad); 10k initial response target `<1 s` met (817 ms); 50k search remains well under 200 ms (62.8 / 41.1 ms) and full-browser 50k JS heap is below the 100 MB normal-dashboard target (78.8 MB total heap, not an incremental measurement). Headless `navigator.storage.estimate().quota` remains 2 GiB with `persisted() === false`; `unlimitedStorage` quota uplift/eviction behaviour in a **headed** profile is still unverified (issues #3/#5).

## Bounded many-entry/incompressible-media archive benchmark

Script: `scripts/hardening/benchmark-archive.mjs` (`node scripts/hardening/benchmark-archive.mjs` after `npm run build:brave`). Synthetic library: **1,000 products**, **1,000 unique random 64 KiB document assets** (65,536,000 bytes ≈ 62.5 MiB incompressible media), seeded directly into IndexedDB; exported as a full archive through the real dashboard Archives UI and downloaded, validated in Node, then imported into a fresh Brave profile through the real Archives UI.

| Measurement | Result |
|---|---|
| Archive file size | 65,951,610 bytes |
| Archive entries | 1,014 (1,000 asset entries + JSON/manifest/README/checksums) |
| Seed time (IndexedDB direct) | 1,218 ms |
| Export time (UI → result) | 5,333 ms |
| Export JS heap | 5.0 MB before → **12.5 MB peak** → 11.0 MB after |
| Node validation (`unzipSync` + all SHA-256 checksums) | 248 ms, **0 mismatches** |
| Import time (fresh profile, Merge) | 13,213 ms |
| Import JS heap | 2.7 MB before → **19.2 MB peak** → 10.8 MB after |
| Post-import counts | 1,000 products, 1,000 assets, 1,000 product-assets; first asset 65,536 bytes, `application/pdf` |
| Assertions | all passed (manifest counts, entry count, incompressible bytes, checksums, import status/counts) |

This closes the bounded many-entry/incompressible-media browser evidence gap but is **not** a multi-GB headed round trip; headed multi-GB and manual cross-browser/OS `.custodarium` round trips remain release gates in issue #4.

## Automated checks actually run

- `npm run typecheck` — passed.
- `npm test` — **178 tests passed across 21 files** (new adversarial note/snapshot sanitisation tests, manifest hardening test, `tests/security-hardening.test.ts` static guards, plus existing archive/capture/dashboard/compare/revisit tests).
- `node scripts/hardening/a11y-brave.mjs` — passed (11 page states, 330 interactive controls, 0 issues).
- `node scripts/hardening/benchmark-dashboard.mjs` — passed functional checks for 10k and 50k; measurements above.
- `node scripts/hardening/benchmark-archive.mjs` — passed all assertions; measurements above.
- `node scripts/dashboard/e2e-brave.mjs`, `node scripts/capture/e2e-brave.mjs`, `node scripts/import/e2e-brave.mjs` — all passed after hardening changes.
- `npm run build` / `npm run build:brave` / `npm run zip:brave` — passed; `dist/custodarium-0.9.5-brave.zip` produced.

## Remaining release gates (not closed by v0.9.5 automation)

- Headed Brave profile quota uplift/eviction, storage-estimate/compaction verification and precise idle RAM attribution (<15 MB target) — issues #3/#5. v0.0.2 headless idle worker/CPU/network observations remain recorded in `docs/testing/FEASIBILITY_RESULTS.md`; no background timers/network were added.
- Live signed-in/regional Amazon/AliExpress/eBay product/list verification and fallback documentation — issue #8; browser bookmark import remains deferred.
- Headed multi-GB archive round trips and manual cross-browser/OS (Brave/Chrome/Firefox) archive round trips — issue #4.
- Store-policy/consent-flow validation, vulnerability-reporting channel setup, reproducible release process and Brave/Chrome/Firefox/Turkish releases — issue #10; see `docs/release/RELEASE_CHECKLIST.md`.
- Manual screen-reader/keyboard/zoom/contrast audit and independent security review; final logo/font/trademark licensing remains open.
- Dev-toolchain npm advisories (not runtime dependencies) tracked in `docs/security/SECURITY_REVIEW.md`.
