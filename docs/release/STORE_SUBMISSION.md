# Browser store submission notes (v1.0.0-beta.1)

**Status:** finalized beta submission packet for the **Windows 11 + Brave beta** (scope decision 2027-01-01); Chrome/Firefox store submissions follow later platform milestones. **Not submitted** and not a substitute for final legal/store-policy sign-off. Verify all statements against the final release artifact before submitting. See `docs/release/RELEASE_CHECKLIST.md` for open gates. Public static website and rendered privacy policy deployed via GitHub Pages on 2027-01-02: <https://attaloslife.github.io/custodarium/> and <https://attaloslife.github.io/custodarium/privacy/> (logged-out HTTP 200 verified; see `docs/release/WEBSITE.md`).

**Verified beta artifact (2027-01-01, Node `v22.24.0`/npm `10.9.9`):** `dist/custodarium-1.0.0-beta.1-brave.zip` and `dist/custodarium-1.0.0-beta.1-chrome.zip` are each **28 entries / 212,343 bytes / 767,049 bytes uncompressed**, SHA-256 `712b416df5062ee187775bac81b2675512d2c8594df22be24e0217871e08e56f` (rebuilt after the live AliExpress wishlist extraction-failure fallback fix, lazy-loaded wishlist scroll scan (AliExpress and Amazon), its early-stop fix, smoother bottom probing, Amazon lazy-list extension/end-of-list marker, dashboard storage footer wording clarification and configurable 1 GiB-default storage budget with footer presets/used-of-budget display/enforcement and archive preference validation; previous 2027-01-01 footer candidate was 209,836 bytes / `42f18f51...`; previous marker candidate was 209,732 bytes / `f4a7c1d5...`; smoother-probe candidate was 209,426 bytes / `84240c4e...`; early-stop-fix candidate was 209,442 bytes / `14aa57a3...`; earlier scan candidate was 209,321 bytes / `b344d1c4...`; fallback-fix candidate was 207,895 bytes / `b1743aef...`; MV-01-era candidate was 207,859 bytes / SHA-256 `6ea0c6a698f0992bc6a18bf7aa7ff9ae37c671fd147a1770661bb33de561dabf`; initial beta-prep commit `3add6a9` produced 206,253 bytes / `d791af6c...`); manifest `version: "1.0.0"`, `version_name: "1.0.0-beta.1"`; permissions unchanged (`unlimitedStorage`, `activeTab`, `scripting`, optional `http/https` hosts); `scripts/release/verify-package.mjs` passed both; `npm run verify` passed 208 tests/25 files (runtime code changes in bulk importer fallback, popup/list lazy-scroll scan including early-stop, smoother bottom-probe and Amazon lazy-list extension/end-of-list marker, dashboard storage footer wording clarification and configurable storage budget enforcement/footer selector; no Dexie migration, new permissions or remote code). `.gitattributes` enforces LF so package checksums are stable across checkouts. Earlier v0.9.5 packaging evidence (identical 206,222-byte 0.9.5 zips reproduced at commit `ae7a657`) is recorded in `docs/testing/HARDENING_RESULTS.md`.

## Single purpose

Custodarium is a local-first product library: save product details, one chosen original-quality image and separate documents from shopping pages the user explicitly visits, then organise, compare and revisit them offline.

## Store listing fields

| Field | Ready-to-use value / draft |
|---|---|
| Extension name | `Custodarium` |
| Short description | `Preserve what you discover. Local-first product library.` |
| Long description | Save products from shopping pages you choose, keep one original-quality image plus separate documents, organise with folders and notes, compare linked products offline, and revisit saved products with consent-based updates and optional inert snapshots. Everything stays in your browser profile; no account, telemetry or cloud backend. |
| Category | Productivity (or Shopping helper where the store requires it) |
| Language | English (Turkish localization is a later milestone; do not claim Turkish UI yet) |
| Homepage / support URL | <https://attaloslife.github.io/custodarium/> / <https://github.com/attaloslife/custodarium/issues> (static public website and privacy page deployed 2027-01-02; source repository <https://github.com/attaloslife/custodarium>) |
| Privacy policy URL | <https://attaloslife.github.io/custodarium/privacy/> (rendered public policy page; logged-out HTTP 200 and required disclosures verified 2027-01-02; canonical source <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md>, whose raw public content matched the repository on 2027-01-02 via `scripts/hardening/mv05-consent-brave.mjs`; earlier GitHub Markdown URL was verified publicly reachable HTTP 200 on 2026-12-28, 2027-01-01 and 2027-01-02; final store-policy/legal approval remains open) |
| Security contact | <https://github.com/attaloslife/custodarium/security/advisories/new> (GitHub private vulnerability reporting; see `SECURITY.md`) |
| Licence | Apache-2.0 (<https://github.com/attaloslife/custodarium/blob/main/LICENSE>) |
| Source code / notices | <https://github.com/attaloslife/custodarium> / `THIRD_PARTY_NOTICES.md` |
| Store screenshots | `docs/release/store-assets/01-library-grid.png`, `02-product-detail.png`, `03-compare.png`, `04-archives.png`, `05-table-view.png` (1280x800 synthetic demo data only; regenerated 2027-01-02 after the storage-budget footer UI so the footer shows the 1.00 GB default budget readout and Storage limit selector; see `docs/release/ASSET_LICENSING.md`) |
| Small/promo assets | `docs/release/store-assets/promo-small-440x280.png` (small promo tile, 440x280) and `docs/release/store-assets/promo-marquee-1400x560.png` (marquee, 1400x560), generated 2026-12-29 from project-owned `assets/branding/logo-horizontal-dark.svg` by `scripts/release/generate-store-promo-assets.mjs`; icons/vector masters remain in `assets/branding/` and `public/icon/` (final legal/trademark sign-off remains an owner gate) |

**Runtime validation note for reviewers:** automated archive/benchmark/e2e checks passed in Brave 159 and Playwright Chromium 147; branded Chrome/Edge/Firefox store-manual validation is deferred to later platform milestones because current branded Chrome ignores command-line `--load-extension`. Do not claim Chrome/Firefox/macOS/Linux compatibility in this beta's store copy. This beta target is Windows 11 + Brave only.

## Permission justifications

| Permission | Justification shown to reviewers/users |
|---|---|
| `activeTab` | Reads the product/list page the user explicitly invokes capture or import on (toolbar click, Advanced Save, or import start); no background browsing access. |
| `scripting` | Extracts product data from the user-invoked active tab and optionally captures an inert sanitised static snapshot when the user enables/requests it. No content scripts or always-on injection. |
| `unlimitedStorage` | Stores original-quality images/documents, notes and optional snapshots locally in the browser profile; the default extension quota is too small for a product library. No remote storage. |
| Optional `http://*/*` and `https://*/*` host permissions | **Not granted at install.** Requested only at user action for the specific media/document origins needed by selected items (and narrow AliExpress domains for the explicit additional AliExpress preview action). Media fetches omit credentials. |

No `host_permissions`, `cookies`, `history`, `tabs`, `downloads`, `webRequest`, `declarativeNetRequest`, `bookmarks`, `management`, `nativeMessaging`, content scripts, web-accessible resources or externally connectable messaging are requested.

## Data-use / privacy disclosures and draft store answers

Use these consistently with `PRIVACY.md`, `docs/security/DATA_HANDLING.md` and actual code; confirm labels with each store's current questionnaire during policy review:

| Store question (typical Chromium/AMO wording) | Draft answer |
|---|---|
| Does the extension collect or transmit user data to the developer or third parties? | **No.** No account, backend, telemetry, analytics, ads, affiliate rewriting or cloud storage. Saved products, notes, images, documents and snapshots remain in extension-origin IndexedDB/OPFS in the user's browser profile unless the user explicitly exports them. |
| Does it sell/transfer data, use it for advertising/creditworthiness/lending or profiling? | **No.** |
| Does it use remote code? | **No.** All JavaScript is bundled in the extension package; CSP `script-src 'self'`; no `eval`, `new Function`, `importScripts` or remote scripts. No remote fonts/styles/executable code are loaded by extension pages. |
| Does it use content scripts or always-on host access? | **No.** Extraction runs only after explicit user action via `activeTab` + `scripting`; optional host permissions are requested at user action for selected media/document origins (and narrow AliExpress domains for the explicit AliExpress preview action). |
| Network use disclosure | Only user-initiated reads of retailer pages/lists and selected media/document downloads during capture/import, using declared permissions; credentials are omitted on media fetches. No passwords, cookies, payment details, addresses, order histories or general browsing history are intentionally collected. Retailer interaction is read-only: no cart/wishlist/account mutation, purchase, CAPTCHA/authentication bypass. |
| Local storage disclosure | Product metadata, options/specifications, original media/documents, thumbnails, notes, folders, legacy tags, manual links, optional sanitised snapshots, settings (including the configurable storage budget; default 1 GiB, raisable to presets/Unlimited) and archive/import metadata are stored locally in IndexedDB/OPFS. |
| User-initiated export warning | `.custodarium` archives are standard ZIP/ZIP64, **unencrypted** in v1, and downloaded only when the user clicks export. Import reads only the file chosen in the file picker. Imported content is validated/sanitised and stored locally. |
| Deletion disclosure | Products go to Trash for explicit permanent deletion; local data is removed when the user deletes it or the extension/browser profile is removed. Shared assets are freed only once unreferenced. |
| Snapshots | Optional inert sanitised static HTML stored locally, off by default; scripts/styles/forms/media/remote loads stripped; re-sanitised on capture, display, export and import. |

## Remote code and content declarations

- **Remote code:** No. All JavaScript is bundled in the extension package; CSP `script-src 'self'`; no `eval`, `new Function`, `importScripts` or remote scripts.
- **Content scripts:** None. Extraction runs only after explicit user action via `activeTab` + `scripting`.
- **Data collection certification:** The extension does not collect or transmit user data to the developer or third parties; it stores user-provided/saved content locally and fetches retailer/media resources only at explicit user request (local-only handling; confirm final wording with store-policy review).
- **Snapshots:** optional inert sanitised static HTML stored locally, off by default; scripts/styles/forms/media/remote loads are stripped.

## Assets and legal checklist

- [ ] Confirm the public privacy-policy URL (<https://attaloslife.github.io/custodarium/privacy/>, deployed 2027-01-02 and verified reachable logged-out HTTP 200 with required disclosures; canonical source `PRIVACY.md` at <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md>, whose raw public content matched the repository on 2027-01-02; earlier GitHub Markdown URL verified 2026-12-28, 2027-01-01 and 2027-01-02) is acceptable in final store-policy/legal review and enter it in the Brave store privacy field.
- [ ] Confirm final logo/icon/font/trademark licensing and review the synthetic store screenshots and project-owned promo tiles (`docs/release/ASSET_LICENSING.md`; 5 screenshots + 2 promo tiles prepared; legal/trademark sign-off remains open).
- [ ] Attach the built beta zip and SHA-256 checksum from `docs/release/RELEASE_NOTES_v1.0.0-beta.1.md`; verify manifest `version_name` (`1.0.0-beta.1`) matches the store beta version field and `version` (`1.0.0`) is accepted by the store.
- [ ] Answer store data-use questions consistently with `PRIVACY.md`, `docs/security/DATA_HANDLING.md` and this document; confirm legal/store-policy review.
- [ ] Review Brave store policy for `unlimitedStorage`, optional host permissions and extension snapshots/sanitisation claims (Chrome/Firefox policy reviews follow with those platform milestones).
- [ ] Run the store-policy/consent-flow smoke in `docs/release/MANUAL_VERIFICATION.md` (MV-05).
- [ ] Record submission/review outcomes and any conditions requested by each store (no credentials or account secrets in repo files).

## Brave store submission session checklist (2027-01-02)

Use with `docs/release/MANUAL_VERIFICATION.md` MV-05 and `docs/release/RELEASE_CHECKLIST.md`. Automated pre-check `scripts/hardening/mv05-consent-brave.mjs` passed **42/42 checks** on 2027-01-02 (permission/CSP/packet consistency, public privacy page logged-out HTTP 200 with required disclosures + canonical `PRIVACY.md` raw content match, fresh install zero granted host origins, idle/fixture-capture network audits with 0 external extension requests, popup no-host/no-save, budget persistence across restart, fixture capture exact bytes). It does not replace the owner/legal review, native-prompt observation or store account actions.

- [ ] Sign in to the Brave store developer account (owner action only; never commit account credentials, 2FA codes, cookies or API tokens). Confirm developer registration/agreements and any beta-channel visibility settings.
- [ ] Attach `dist/custodarium-1.0.0-beta.1-brave.zip` and record the expected artifact check: **28 entries, 212,343 bytes, 767,049 bytes uncompressed, SHA-256 `712b416df5062ee187775bac81b2675512d2c8594df22be24e0217871e08e56f`**; confirm manifest `version: "1.0.0"` + `version_name: "1.0.0-beta.1"` and that the store beta/version field accepts the prerelease label (or follow the store's beta channel mechanism without changing the package).
- [ ] Paste listing fields from the table above: name, short/long description, category, language (English only; do not claim Turkish UI), homepage/support URL, privacy policy URL, security contact, Apache-2.0 licence and source/notices links.
- [ ] Paste the **Single purpose** text and the **Permission justifications** table (`activeTab`, `scripting`, `unlimitedStorage`, optional `http/https` hosts not granted at install). Confirm the submission form distinguishes optional host access and does not show install-time host permissions.
- [ ] Complete data-use/privacy declarations consistently with `PRIVACY.md` and the table above: no developer/third-party data collection or transmission, no sale/transfer/ads/profiling, no remote code, no content scripts/always-on host access, local-only IndexedDB/OPFS storage including the configurable 1 GiB-default storage budget setting, optional snapshots off by default and inert/sanitised, unencrypted user-initiated `.custodarium` exports, read-only retailer interaction with no credential/cookie collection or CAPTCHA/auth bypass.
- [ ] Upload the 5 refreshed synthetic 1280x800 screenshots (`docs/release/store-assets/01-library-grid.png`, `02-product-detail.png`, `03-compare.png`, `04-archives.png`, `05-table-view.png`) and 2 promo tiles (`promo-small-440x280.png`, `promo-marquee-1400x560.png`); confirm `THIRD_PARTY_NOTICES.md` and `docs/release/ASSET_LICENSING.md` are reviewed and final logo/font/trademark sign-off is recorded before submission.
- [ ] Consent-flow observation in a fresh disposable Brave profile using the production beta build/package: install shows no host permissions; opening popup on a synthetic product page requests nothing until an explicit save; the native optional-origin prompt appears only on explicit save with a clear origin reason; denying/cancelling leaves no partial product; optional AliExpress "Load AliExpress thumbnails & full details" requests only the narrow AliExpress origins after that explicit click; idle dashboard and capture show no developer/telemetry endpoints (automated pre-check covers headless equivalents).
- [ ] Submit for review only after the owner/legal sign-off above; record submission date, store/channel, submitted version/hash, reviewer questions/conditions and outcome in `docs/release/MANUAL_VERIFICATION.md` MV-05 sign-off table and `docs/release/RELEASE_CHECKLIST.md` (no account secrets). If changes are requested, fix/verify/repack, update the hash and docs, and re-submit. Publish/tag Brave `v1.0.0-beta.1` only after store approval and explicit owner go-ahead.
