# Browser store submission notes (pre-beta)

**Status:** prepared draft for Brave/Chrome/Firefox store submission; **not submitted** and not a substitute for final legal/store-policy review. Verify all statements against the final release artifact before submitting. See `docs/release/RELEASE_CHECKLIST.md` for remaining gates. Local artifact verified 2026-12-27: `dist/custodarium-0.9.5-brave.zip` and `dist/custodarium-0.9.5-chrome.zip` are each 206,222 bytes / 28 entries with SHA-256 `e8d1546eb64ff76424fcc02632d153cb701313b282bc80472503c0ae63f8b86b` (version `0.9.5`, permissions unchanged; `scripts/release/verify-package.mjs` passed both). The artifact was reproduced from a clean checkout at commit `ae7a657` with Node `v22.24.0`/npm `10.9.9` (`npm ci`, `npm run verify`, Brave/Chrome builds and zips, `verify-package`), with `.gitattributes` enforcing LF so package checksums are stable across checkouts. This artifact still requires final store-policy/legal review before submission.

## Single purpose

Custodarium is a local-first product library: save product details, one chosen original-quality image and separate documents from shopping pages the user explicitly visits, then organise, compare and revisit them offline.

## Permission justifications

| Permission | Justification shown to reviewers/users |
|---|---|
| `activeTab` | Reads the product/list page the user explicitly invokes capture or import on (toolbar click, Advanced Save, or import start); no background browsing access. |
| `scripting` | Extracts product data from the user-invoked active tab and optionally captures an inert sanitised static snapshot when the user enables/requests it. No content scripts or always-on injection. |
| `unlimitedStorage` | Stores original-quality images/documents, notes and optional snapshots locally in the browser profile; the default extension quota is too small for a product library. No remote storage. |
| Optional `http://*/*` and `https://*/*` host permissions | **Not granted at install.** Requested only at user action for the specific media/document origins needed by selected items (and narrow AliExpress domains for the explicit additional AliExpress preview action). Media fetches omit credentials. |

No `host_permissions`, `cookies`, `history`, `tabs`, `downloads`, `webRequest`, `declarativeNetRequest`, `bookmarks`, `management`, `nativeMessaging`, content scripts, web-accessible resources or externally connectable messaging are requested.

## Data-use / privacy disclosures

- **Local storage only:** product metadata, options/specifications, original media/documents, thumbnails, notes, folders, tags, manual links, optional sanitised snapshots, settings and archive/import metadata are stored in local IndexedDB/OPFS inside the browser profile.
- **No sale/transfer:** no data is sold, transferred, shared with third parties, used for advertising, creditworthiness, lending or profiling.
- **No telemetry/analytics/backend:** no extension-owned backend, account, analytics, ads, affiliate-link rewriting or remote executable code.
- **Network use:** only user-initiated reads of retailer pages/lists and selected media/document downloads during capture/import, using the declared permissions; credentials are omitted on media fetches. No passwords, cookies, payment details, addresses, order histories or general browsing history are intentionally collected.
- **Retailer interaction is read-only:** no cart/wishlist/account mutation, purchase, CAPTCHA bypass or authentication bypass.
- **User-initiated export:** `.custodarium` archives are standard ZIP/ZIP64, **unencrypted** in v1, and downloaded only when the user clicks export. Import reads only the file chosen in the file picker.
- **Deletion:** products go to Trash for explicit permanent deletion; local data is removed when the user deletes it or the extension/browser profile is removed.

Privacy policy source: `PRIVACY.md` (must be published at a public URL for store submission). Security contact/policy: `SECURITY.md` (GitHub private vulnerability reporting enabled).

## Remote code and content declarations

- **Remote code:** No. All JavaScript is bundled in the extension package; CSP `script-src 'self'`; no `eval`, `new Function`, `importScripts` or remote scripts.
- **Content scripts:** None. Extraction runs only after explicit user action via `activeTab` + `scripting`.
- **Data collection certification:** The extension does not collect or transmit user data to the developer or third parties; it stores user-provided/saved content locally and fetches retailer/media resources only at explicit user request.
- **Snapshots:** optional inert sanitised static HTML stored locally, off by default; scripts/styles/forms/media/remote loads are stripped.

## Store listing draft

- **Name:** Custodarium
- **Short description:** Preserve what you discover. Local-first product library.
- **Long description:** Save products from shopping pages you choose, keep one original-quality image plus separate documents, organise with folders and notes, compare linked products offline, and revisit saved products with consent-based updates and optional inert snapshots. Everything stays in your browser profile; no account, telemetry or cloud backend.
- **Category:** Productivity (or Shopping helper where the store requires it)
- **Languages:** English (Turkish localization is a later milestone; do not claim Turkish UI yet).
- **Runtime validation note for reviewers:** automated archive/benchmark checks passed in Brave 159 and Playwright Chromium 147; branded Chrome/Edge/Firefox store-manual validation remains pending because current branded Chrome ignores command-line `--load-extension`. Do not claim full Chrome/Firefox compatibility in store copy until that manual/store validation is recorded.

## Assets and legal checklist

- [ ] Publish `PRIVACY.md` at a stable public URL and use it in the store privacy field.
- [ ] Confirm final logo/icon/font/trademark licensing and that store promotional screenshots use only synthetic/demo data (no real private retailer pages or user library). (`THIRD_PARTY_NOTICES.md` covers third-party dependencies; logo/font/trademark sign-off remains open.)
- [ ] Attach the built zip and its SHA-256 checksum from the release notes; verify manifest version matches the store version.
- [ ] Answer store data-use questions consistently with `PRIVACY.md`, `docs/security/DATA_HANDLING.md` and this document.
- [ ] Review Brave/Chrome/Firefox policy differences for `unlimitedStorage`, optional host permissions and extension snapshots/sanitisation claims.
- [ ] Record submission/review outcomes and any conditions requested by each store.
