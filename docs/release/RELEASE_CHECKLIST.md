# Release and store-policy checklist (pre-beta)

**Status:** pre-release checklist for v1.0.0-beta/v1.0.0; not all items are complete. Automated v0.9.5 evidence is in `docs/testing/HARDENING_RESULTS.md` and `docs/security/SECURITY_REVIEW.md`.

## Reproducible build and verification

- [ ] Clean checkout on Node.js version from `.nvmrc`; `npm ci` succeeds using committed `package-lock.json`.
- [ ] `npm run verify` passes (typecheck, tests, default Chrome MV3 build).
- [ ] `npm run build:brave` and `npm run zip:brave` produce the release archive without unexpected files (no feasibility lab/dev entrypoints, no source maps containing private data, no remote code).
- [ ] Re-run `node scripts/dashboard/e2e-brave.mjs`, `node scripts/capture/e2e-brave.mjs`, `node scripts/import/e2e-brave.mjs`.
- [ ] Re-run hardening scripts (`a11y-brave.mjs`, `benchmark-dashboard.mjs`, `benchmark-archive.mjs`) and record results/machine/browser versions in `docs/testing/HARDENING_RESULTS.md`.
- [ ] `npm audit --omit=dev` reports zero runtime vulnerabilities; review dev-toolchain advisories and record disposition.
- [ ] Confirm extension zip size/hash and version in manifest/package/zip metadata match release notes and `CHANGELOG.md`.
- [ ] Confirm database schema version/migration tests and archive format version remain compatible with previous unreleased builds/archives.

## Browser store policy and consent flows

- [ ] Review Brave/Chrome/Firefox extension-store policies for `activeTab`, `scripting`, `unlimitedStorage`, optional `http/https` host permissions and user-gesture permission prompts.
- [ ] Verify permission justifications and privacy disclosures match actual code (`PRIVACY.md`, `docs/security/PERMISSIONS.md`, `docs/security/DATA_HANDLING.md`).
- [ ] Verify no telemetry/analytics/ads/affiliate rewriting, no remote executable code, no credential/cookie collection and no unattended retailer mutations.
- [ ] Verify archive unencrypted warning and browser-profile-loss backup warning are visible before release.
- [ ] Verify extension name/description/icons/trademark/font licensing and any store assets are cleared; final logo/font/trademark licensing remains an open gate until confirmed.
- [ ] Enable/document a tested confidential vulnerability-reporting channel and supported-version policy in `SECURITY.md` before beta.

## Manual and headed verification gates

- [ ] Headed Brave profile quota uplift with `unlimitedStorage`, eviction/storage-estimate/compaction behaviour and idle RAM attribution (<15 MB target).
- [ ] Manual screen-reader, keyboard-only, zoom/reflow and colour-contrast review of popup, capture, import and dashboard dialogs.
- [ ] Headed multi-GB and many-entry archive export/import benchmark with bounded memory; manual cross-browser/OS (Brave/Chrome/Firefox) `.custodarium` round trips.
- [ ] Live signed-in/regional Amazon, AliExpress and eBay product/list verification with documented fallbacks and no credential/cookie collection; browser bookmark import decision recorded.
- [ ] Verify store-policy/consent flows in Brave, Chrome and Firefox; then publish Brave v1.0.0-beta/stable and validate Chrome/Firefox/Turkish with migration tests.
