# Browser store submission notes (v1.0.0-beta.1)

**Status:** finalized beta submission packet for the **Windows 11 + Brave beta** (scope decision 2027-01-01); Chrome/Firefox store submissions follow later platform milestones. **Not submitted** and not a substitute for final legal/store-policy sign-off. Verify all statements against the final release artifact before submitting. See `docs/release/RELEASE_CHECKLIST.md` for open gates.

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
| Homepage / support URL | <https://github.com/attaloslife/custodarium> / <https://github.com/attaloslife/custodarium/issues> |
| Privacy policy URL | <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md> (public repository; verified publicly reachable HTTP 200 on 2026-12-28 and again 2027-01-01; final store-policy/legal approval remains open) |
| Security contact | <https://github.com/attaloslife/custodarium/security/advisories/new> (GitHub private vulnerability reporting; see `SECURITY.md`) |
| Licence | Apache-2.0 (<https://github.com/attaloslife/custodarium/blob/main/LICENSE>) |
| Source code / notices | <https://github.com/attaloslife/custodarium> / `THIRD_PARTY_NOTICES.md` |
| Store screenshots | `docs/release/store-assets/01-library-grid.png`, `02-product-detail.png`, `03-compare.png`, `04-archives.png`, `05-table-view.png` (1280x800 synthetic demo data only; see `docs/release/ASSET_LICENSING.md`) |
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

- [ ] Confirm the public privacy-policy URL (<https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md>, verified reachable HTTP 200 on 2026-12-28 and 2027-01-01) is acceptable in final store-policy/legal review and enter it in the Brave store privacy field.
- [ ] Confirm final logo/icon/font/trademark licensing and review the synthetic store screenshots and project-owned promo tiles (`docs/release/ASSET_LICENSING.md`; 5 screenshots + 2 promo tiles prepared; legal/trademark sign-off remains open).
- [ ] Attach the built beta zip and SHA-256 checksum from `docs/release/RELEASE_NOTES_v1.0.0-beta.1.md`; verify manifest `version_name` (`1.0.0-beta.1`) matches the store beta version field and `version` (`1.0.0`) is accepted by the store.
- [ ] Answer store data-use questions consistently with `PRIVACY.md`, `docs/security/DATA_HANDLING.md` and this document; confirm legal/store-policy review.
- [ ] Review Brave store policy for `unlimitedStorage`, optional host permissions and extension snapshots/sanitisation claims (Chrome/Firefox policy reviews follow with those platform milestones).
- [ ] Run the store-policy/consent-flow smoke in `docs/release/MANUAL_VERIFICATION.md` (MV-05).
- [ ] Record submission/review outcomes and any conditions requested by each store (no credentials or account secrets in repo files).
