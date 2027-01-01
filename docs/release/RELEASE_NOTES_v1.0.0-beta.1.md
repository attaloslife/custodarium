# Custodarium v1.0.0-beta.1 release notes (prepared)

**Status:** prepared release candidate for a first public **Windows 11 + Brave** beta. **Not published or tagged yet**; publish/tag only after the remaining manual, store-policy, account and legal gates in [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) are reviewed and explicitly accepted by the project owner. Scope decision 2027-01-01: Linux/macOS, Firefox and branded Chrome are deferred to later platform milestones and are not claimed supported by this beta. This file is the source for the future GitHub pre-release notes.

**Date prepared:** 2026-12-28 (updated 2027-01-01 after the live AliExpress wishlist fallback fix, lazy-loaded wishlist scroll scan (AliExpress and Amazon), its early-stop fix, smoother bottom probing, Amazon end-of-list marker and clarified dashboard storage footer counts; updated with scoped Windows 11 + Brave scope, MV-02 scoped PASS, expanded live retailer self-report and deferred MV-03)

## What is in this beta

Custodarium is a local-first, offline-capable product library for **Windows 11 + Brave (Chromium MV3)** in this beta (Chrome/Firefox remain development targets; macOS/Linux validation is deferred):

- **Capture:** universal/manual capture, Quick Save, Advanced Save, selected variation, one chosen original-quality image plus separate documents, destination folders, optional inert sanitised static snapshots (off by default).
- **Retailers and import:** Amazon, AliExpress and eBay adapters with read-only product/list extraction and a bulk importer (preview, deduplication, persistent queue, retry/pause/resume/cancel, pasted URLs, one chosen image per item). AliExpress wishlist/cart discovery runs a bounded, user-initiated scroll scan that loads lazily rendered cards (no clicks, navigation or account changes) and restores the tab's previous scroll position; a 2026-12-31 follow-up fixed early stopping on a 41-item real wishlist where lazy loading occurs beyond the first viewports, and a 2027-01-01 refinement makes intermediate scrolling settle briefly while keeping a single subtle end-of-list probe (the owner reported the fixed scan works live on the 41-item wishlist). Browser bookmark import is deferred and no `bookmarks` permission is requested.
- **Library:** offline grid/table dashboard, nested folders, search/filter/sort, notes, favourites, archive/trash/restore/permanent delete, exact local-library storage reporting (distinguishing linked product files, unique SHA-256-deduplicated files and thumbnails, with a tooltip explaining file sharing) and orphan cleanup.
- **Revisit updates:** consent-based diff on already-archived products with **Update All**, **Review Changes**, **Keep Original** and **Dismiss**; missing fields never clear known data and notes/folders/tags/links/originals are protected.
- **Compare/link:** side-by-side offline comparison of selected or manually linked products, original-currency price/shipping/total with no conversion, transparent 5-star normalized weighted ratings and spec difference highlights.
- **Portable archives:** `.custodarium` standard ZIP/ZIP64 library export/import (full, folder, product; merge/folder/replace import) with original bytes, SHA-256 checksums, JSON Schemas and cross-tool validation.
- **Hardening:** 200 automated tests across 24 files, strict production CSP, minimal permissions, hostile archive/sanitizer validation, accessibility-tree/contrast/reflow/reduced-motion/keyboard audit plus the MV-01 assisted accessibility/keyboard/zoom/forced-colors walkthrough and MV-01 human Windows Narrator/keyboard/physical-zoom/contrast/reduced-motion session (2026-12-29, scoped PASS), 10k/50k and 2,000-image dashboard stress, headed Brave/Playwright Chromium 4.06 GiB archive round trips, headed Brave storage/idle/failure-mode checks, isolated extension-target heap/extension-process checks in Brave 159 + Playwright Chromium 147 (7/7 each, empty/2-product states, 2026-12-29) and package verification. MV-01 fixes include nested focus traps with inert backgrounds, dialog descriptions/live status announcements, roving detail-tab keyboard navigation, accessible card status names, narrow table/capture/popup reflow fixes, duplicate-row contrast and forced-colors borders/outlines. The 2026-12-31 fixes expand the existing genuine list-card metadata fallback to product-page extraction failures (e.g. AliExpress wishlist cards whose product page lacks an extractable name), while pasted URLs and unknown/internal errors still fail normally, and add a bounded read-only scroll scan for AliExpress and Amazon lists that render cards lazily as the page scrolls (merge/dedupe snapshots, stop at end or hard limits, restore scroll position, no persistent observer/polling); an early-stop fix after a 41-item live wishlist report lets the scan keep moving through already-loaded cards (90 steps / 45 s caps; a 2027-01-01 refinement probes for more content only at the actual list end with a single small nudge and short mid-list settle waits to avoid repeated visible bouncing). The scroll scan is covered by unit/JSDOM synthetic tests; the owner reported the fixed scan works on the 41-item live wishlist and that the smoother bottom probing is much better live (2027-01-01), and noted Amazon wishlists also show lazy loading (Amazon adapter now uses the same bounded scan, and its scroll step detects the explicit "End of list" `#endOfListMarker` so a quiet bottom without the marker is not treated as the end; live Amazon retest pending). The 2027-01-01 dashboard storage footer clarification followed a live report of a 516-product library showing 497 files/thumbnails: aggregate counts from the user's export confirmed 516 image links to 497 unique SHA-256 assets (identical images shared across products, nothing missing), and the footer now shows `linked files, unique files, thumbnails` with an explanatory tooltip (covered by media-storage/database tests and updated dashboard e2e). MV-02 real-library responsiveness passed 19/19 checks on a disposable copy of the owner's 516-product export in Brave 159 headless+headed and Playwright Chromium 147 headless, and the owner accepted the combined real-profile self-report plus automated evidence as scoped MV-02 PASS (2027-01-01). The owner also reported on 2027-01-01 that multiple real AliExpress wishlists, multiple real Amazon wishlists and an eBay list imported successfully in Windows Brave; full product-page/cart/regional/blocked-page/optional-permission matrix rows remain unverified and are listed as limitations.

## Artifacts and checksums

Built and verified on 2027-01-01 with portable Node `v22.24.0` / npm `10.9.9` (`.nvmrc` = 22), matching the LF-normalized source tree. Both ZIPs contain identical bytes in this version.

| Browser package | File (release asset to attach) | Entries | Size | Uncompressed | SHA-256 |
|---|---|---:|---:|---:|---|
| Brave MV3 | `dist/custodarium-1.0.0-beta.1-brave.zip` | 28 | 209,836 bytes | 758,767 bytes | `42f18f513fe5c8c20274819284d49efa10e9c2c5c429baa2028a4b6b0e4323b1` |
| Chrome MV3 (development artifact; not part of this beta release/support) | `dist/custodarium-1.0.0-beta.1-chrome.zip` | 28 | 209,836 bytes | 758,767 bytes | `42f18f513fe5c8c20274819284d49efa10e9c2c5c429baa2028a4b6b0e4323b1` |

- Manifest metadata: `version: "1.0.0"` (Chromium numeric version requirement) and `version_name: "1.0.0-beta.1"`; the popup/dashboard and archive `applicationVersion` display the full beta semver via `version_name`.
- Permissions unchanged: `unlimitedStorage`, `activeTab`, `scripting` plus optional `http://*/*` / `https://*/*` host permissions (not granted at install). No manifest permissions, database schema migrations or archive-format/limit changes were introduced for beta prep, the 2026-12-31 fallback/lazy-scan/early-stop/smooth-probe fixes, or the 2027-01-01 Amazon lazy-list extension/end-of-list marker and clarified dashboard storage footer wording.
- Verify locally before attaching:

```bash
# Node 22, from the requested commit
npm ci
npm run verify
npm run build:brave && npm run zip:brave
npm run zip
node scripts/release/verify-package.mjs
node scripts/release/verify-package.mjs --browser chrome
node scripts/release/generate-third-party-notices.mjs --check
```

- `scripts/release/verify-package.mjs` passed both packages with 28 entries and no unexpected files/source patterns, and asserts `version_name` matches the beta semver.
- Reproducibility: a fresh clean clone of beta-prep commit `3add6a9` with portable Node `v22.24.0`/npm `10.9.9` passed `npm ci`, `npm run verify` (184 tests/23 files at that commit), notices `--check`, both builds/zips and both package verifiers, reproducing that commit's 206,253-byte zips (SHA-256 `d791af6cea8a26b41514e98b09e203ad7acf7c6833f43239b432a703a61db618`). The MV-01 accessibility fixes changed source/CSS bytes and produced 28-entry, 207,859-byte, 753,190-byte-uncompressed packages (SHA-256 `6ea0c6a698f0992bc6a18bf7aa7ff9ae37c671fd147a1770661bb33de561dabf`), reproduced from a fresh clean clone of MV-01 commit `96a0a0e` with portable Node `v22.24.0`/npm `10.9.9`. The 2026-12-31 extraction-failure fallback fix produced 28-entry, 207,895-byte, 753,364-byte-uncompressed packages (SHA-256 `b1743aef001d63e6440ac4600b0f0da0a85f02dfb5a2e8a2da55629771f4ffd7`). The subsequent 2026-12-31 lazy-loaded list scroll scan produced 28-entry, 209,321-byte, 757,293-byte-uncompressed packages (SHA-256 `b344d1c4f283ac0de24d0a5574c04c2dae993bc1c94acaa766bef71869dfcc04`). The 2026-12-31 early-stop fix produced 28-entry, 209,442-byte, 757,626-byte-uncompressed packages (SHA-256 `14aa57a3f9b9e20b348dce135a8718702478684f8be5ed94760d1c1bcef41e15`). The 2027-01-01 smoother bottom-probing refinement produced 28-entry, 209,426-byte, 757,571-byte-uncompressed packages (SHA-256 `84240c4e3189da39489864ddd35e5cf28aabf7f88328edfc2e9fe0752cc7df63`). The 2027-01-01 Amazon lazy-list extension produced 28-entry, 209,468-byte, 757,668-byte-uncompressed packages (SHA-256 `25f7bdfdc09a8f46567d63a8efad7067da808bd48a66ebbfd8ec83fb7d291aac`). The subsequent 2027-01-01 explicit end-of-list marker change produced 28-entry, 209,732-byte, 758,396-byte-uncompressed packages (SHA-256 `f4a7c1d52632e946b18e5e3cff34e0c82bdeb4b9b6a6eb484caa11b4b380dd40`). The 2027-01-01 dashboard storage footer wording clarification changed source bytes again; the current packages were rebuilt and both verified with Node `v22.24.0` (28 entries, 209,836 bytes, 758,767 bytes uncompressed, SHA-256 `42f18f513fe5c8c20274819284d49efa10e9c2c5c429baa2028a4b6b0e4323b1`).

## Privacy, security and data-handling summary

- No account, backend, cloud storage, telemetry, analytics, advertising or affiliate-link rewriting; no remote executable code, content scripts or always-on host access.
- Saved products/notes/images/documents/snapshots stay in extension-origin IndexedDB/OPFS in the browser profile unless the user explicitly exports them.
- Retailer access is read-only and user-initiated; credentials/cookies/payment details are never intentionally collected and media fetches omit credentials; no CAPTCHA/authentication bypass or cart/wishlist/order mutation.
- `.custodarium` archives are **unencrypted** in v1 and may reveal saved products, notes and files; SHA-256 checksums detect corruption, not authenticity.
- Local storage is not encrypted and not guaranteed against browser eviction under disk pressure (`persisted()`/`persist()` remain false in tested Brave); users should keep exported backups.
- Privacy policy: [`PRIVACY.md`](../../PRIVACY.md) (public URL <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md>, verified publicly reachable HTTP 200 again on 2027-01-01; final store-policy/legal approval remains open). Security reporting: [`SECURITY.md`](../../SECURITY.md) (GitHub private vulnerability reporting; no bug bounty or independent audit claim). Third-party notices: [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md). Asset provenance: [`ASSET_LICENSING.md`](ASSET_LICENSING.md).

## Installation for beta testers

**Brave on Windows 11 (the beta target):** install the packed beta from the Brave extension store once published, or use a disposable profile for local testing: build with `npm run build:brave`, open `brave://extensions`, enable Developer mode, choose **Load unpacked** and select `dist/brave-mv3` (or unzip the Brave package). Reload the extension after rebuilding.

**Chrome:** not supported in this beta. `npm run build` / `dist/custodarium-1.0.0-beta.1-chrome.zip` is a development artifact and branded Chrome runtime/store validation remains deferred to the Chrome milestone; automated Chrome-channel runs used Playwright Chromium 147.

**Firefox and macOS/Linux:** not supported in this beta; no Firefox package, macOS/Linux Brave package or compatibility claim is made for this release. Cross-platform and Chrome/Firefox validation are deferred to later milestones.

## Known limitations and open gates (not claimed complete)

These remain explicit release gates; see [`MANUAL_VERIFICATION.md`](MANUAL_VERIFICATION.md) and [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md):

- MV-01 human Windows Narrator/keyboard/physical-200%-400%-zoom/light-dark/all-four-contrast-themes/reduced-motion walkthrough passed 2026-12-29 (project owner, self-reported; Windows 11 Pro + Brave 159.1.101.63 + Windows Narrator 10.0.26100.8972 + synthetic local fixtures). First native Brave permission bubble was not auto-announced by Narrator (browser UI; reachable via Tab, later announced). Scoped result only: other OS/browsers/screen readers are not covered, and the automated AX/contrast/reflow/reduced-motion/keyboard passes do not constitute a complete WCAG claim.
- Real-library responsiveness: MV-02 scoped PASS recorded from owner real-profile self-report plus the 19/19 real-export harness in Brave 159 headless+headed (516 products / 497 unique images; synthetic 2,000-image stress also passes in Brave 159 and Playwright Chromium 147).
- Cross-OS and other browsers: macOS/Linux, Firefox and branded Chrome runtime/real-user multi-GB archive round trips are **deferred** for this Windows 11 + Brave beta and not claimed (synthetic 4.06 GiB round trips pass in Brave 159 and Playwright Chromium 147; user-reported manual full export/import and 2-/3-product compare smoke passed earlier).
- Live signed-in/regional Amazon, AliExpress and eBay verification with documented fallbacks and no credential/cookie collection (synthetic fixture tests pass; owner self-reports multiple real AliExpress/Amazon wishlists and an eBay list importing successfully in Windows Brave on 2027-01-01; full product-page extraction for blocked pages, optional AliExpress full-details flow, cart/regional variants and remaining matrix rows remain unverified).
- Store-policy/consent-flow validation in the Brave store, store account submission, final privacy-policy wording/URL approval, final logo/font/trademark legal sign-off and independent third-party security audit.
- Optional destructive forced storage-eviction/real disk-full observation and large real-library memory measurement (isolated extension-target heap/extension-process checks passed in empty/2-product states in Brave 159 and Playwright Chromium 147 on 2026-12-29; whole-tree idle bounds are recorded in `docs/testing/HARDENING_RESULTS.md`).
- Dev-toolchain `npm audit` advisories remain in build-only packages; `npm audit --omit=dev` reports zero runtime vulnerabilities.
- Browser bookmark import is deferred; Turkish localisation, Chrome stable and Firefox are later milestones.

## Store assets

Synthetic 1280x800 store-listing screenshots (generated demo data and placeholder product art only; no real retailer pages, logos or user library) are in [`store-assets/`](store-assets/) and can be regenerated with `node scripts/release/capture-store-screenshots.mjs` after `npm run build:brave`:

- `01-library-grid.png`
- `02-product-detail.png`
- `03-compare.png`
- `04-archives.png`
- `05-table-view.png`

Project-owned promotional tiles (generated 2026-12-29 from `assets/branding/logo-horizontal-dark.svg` with system fallback fonts and local inline rendering only; no external network/third-party assets) are in [`store-assets/`](store-assets/) and can be regenerated with `node scripts/release/generate-store-promo-assets.mjs`:

- `promo-small-440x280.png` (440x280, 11,381 bytes)
- `promo-marquee-1400x560.png` (1400x560, 31,326 bytes)
