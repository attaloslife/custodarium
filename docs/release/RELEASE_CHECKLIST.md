# Release and store-policy checklist (pre-beta)

**Status:** pre-release checklist for v1.0.0-beta/v1.0.0; not all items are complete. Automated and headed v0.9.5 evidence is in `docs/testing/HARDENING_RESULTS.md` and `docs/security/SECURITY_REVIEW.md`; store draft is in `docs/release/STORE_SUBMISSION.md`.

## Reproducible build and verification

- [x] Clean checkout on Node.js version from `.nvmrc`; `npm ci` succeeds using committed `package-lock.json`: verified at commit `af94828` with portable Node `v22.24.0`/npm `10.9.9` in a fresh clone (no local modifications): `npm ci`, `npm run verify` (179 tests/21 files), `npm run build:brave`, `npm run zip:brave`, `npm run zip`, both `verify-package.mjs` runs, `dashboard/e2e-brave.mjs`, `a11y-brave.mjs` and `benchmark-archive.mjs` passed; clean-build package hash matched the LF-normalized working-tree build. `.gitattributes` enforces LF text checkouts so Vite/WXT package output is reproducible across checkout line endings (an initial CRLF clone produced different HTML/SVG bytes/hash; fixed and re-verified).
- [x] `npm run verify` passes (typecheck, 179 tests across 21 files, default Chrome MV3 build).
- [x] `npm run build:brave` / `npm run zip:brave` / `npm run zip` produce release archives without unexpected files (no feasibility lab/dev entrypoints, no source maps containing private data, no remote code).
- [x] Re-run `node scripts/dashboard/e2e-brave.mjs`, `node scripts/capture/e2e-brave.mjs`, `node scripts/import/e2e-brave.mjs` after CSS/reader changes - all passed 2026-12-27.
- [x] Re-run hardening scripts and record results/machine/browser versions in `docs/testing/HARDENING_RESULTS.md`: `a11y-brave.mjs` (11 states/330 controls/0 issues), `benchmark-dashboard.mjs` (10k/50k), `benchmark-archive.mjs` (Brave + Playwright Chromium), `benchmark-archive-multigb-brave.mjs` (Brave + Playwright Chromium, 4.06 GiB round trips), `headed-storage-brave.mjs` (7/7), `headed-idle-brave.mjs` (5/5).
- [x] `npm audit --omit=dev` reports zero runtime vulnerabilities; 9 dev-toolchain advisories reviewed and disposition recorded in `docs/security/SECURITY_REVIEW.md`.
- [x] Confirm extension zip size/hash and version in manifest/package/zip metadata match release notes and `CHANGELOG.md`: Brave and Chrome zips are each 28 entries, 205,906 bytes, 746,259 bytes uncompressed, SHA-256 `07bd11d56d41e7e695a894fa540f72dafd08ac9bd4f32987a1343e2b0f7f2bea`, version `0.9.5`; `scripts/release/verify-package.mjs` passed both.
- [x] Confirm database schema version/migration tests and archive format version remain compatible with previous unreleased builds/archives (179 tests include schema/archive compatibility; no schema or archive-format changes).

## Browser store policy and consent flows

- [ ] Review Brave/Chrome/Firefox extension-store policies for `activeTab`, `scripting`, `unlimitedStorage`, optional `http/https` host permissions and user-gesture permission prompts; `docs/release/STORE_SUBMISSION.md` contains the draft justifications/declarations.
- [ ] Verify permission justifications and privacy disclosures match actual code (`PRIVACY.md`, `docs/security/PERMISSIONS.md`, `docs/security/DATA_HANDLING.md`); publish `PRIVACY.md` at a public URL for the store privacy field.
- [ ] Verify no telemetry/analytics/ads/affiliate rewriting, no remote executable code, no credential/cookie collection and no unattended retailer mutations against the final artifact (automated static guards and package verifier pass; store-policy/account review remains).
- [x] Verify archive unencrypted warning and browser-profile-loss backup warning are visible in the Archives dialog and documented (dashboard e2e and docs).
- [ ] Verify extension name/description/icons/trademark/font licensing and any store assets are cleared; final logo/font/trademark licensing remains an open gate until confirmed.
- [x] Enable/document a tested confidential vulnerability-reporting channel and supported-version policy in `SECURITY.md` before beta (GitHub private vulnerability reporting enabled and verified; no bounty/audit claim).

## Manual and headed verification gates

- [x] Headed Brave storage quota uplift with `unlimitedStorage`, restart durability, delete/restart compaction/reclamation (40 x 64 MiB = 2.5 GiB written despite stale 2 GiB reported quota; 7/7 checks) and headed whole-tree idle CPU/network/memory bound (5 paired trials; median +6.5 MB working set / +2.6 MB private memory, paired CPU +0.375% of one core; 5/5 checks).
- [ ] Forced storage-eviction observation and isolated extension-heap measurement beyond the whole-tree bound (`persisted()`/`persist()` remain false; forcing eviction is destructive and not performed).
- [x] Headed multi-GB (4.06 GiB / 520 x 8 MiB) archive export/import and bounded 1,000-entry archive benchmarks with bounded renderer heap in Brave 159 and Playwright Chromium 147; sequential production reader fix and 2.5 MiB chunked-asset test added.
- [ ] Manual cross-OS (macOS/Linux) and Firefox `.custodarium` round trips, real-user multi-GB data, and branded Chrome runtime loading (branded Chrome 159 ignores `--load-extension`; `chrome-mv3` build/package was verified and benchmarked in Playwright Chromium 147). Manual screen-reader, assistive-technology, keyboard and zoom walkthrough of popup/capture/import/dashboard dialogs remains a human release gate (automated AX/contrast/reflow/reduced-motion/keyboard checks pass).
- [ ] Live signed-in/regional Amazon, AliExpress and eBay product/list verification with documented fallbacks and no credential/cookie collection; browser bookmark import decision recorded.
- [ ] Verify store-policy/consent flows in Brave, Chrome and Firefox; then publish Brave v1.0.0-beta/stable and validate Chrome/Firefox/Turkish with migration tests.
- [ ] Independent third-party security audit (internal review and automated/headed evidence recorded; no independent audit or bug bounty claimed).
