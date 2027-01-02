# Custodarium Privacy Policy

**Effective date:** 2026-12-28
**Public URL:** <https://attaloslife.github.io/custodarium/privacy/>
**Canonical source:** <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md>
**Applies to:** the Custodarium browser extension and project documentation (beta and subsequent releases until replaced).

Custodarium is a local-first, open-source browser extension that helps you save, organise and revisit product information from shopping pages you choose to visit. This policy explains what the extension stores, when it accesses the network, and what it does not collect.

## Summary

- Custodarium does **not** require an account and has **no backend, cloud storage, telemetry, analytics, advertising or affiliate-link rewriting**.
- The developer does **not** collect, receive, sell, rent or share your saved products, notes, images, documents, snapshots, browsing activity or other personal data.
- Saved library data stays in your browser profile on your device unless you explicitly export it.
- Network access happens only when you explicitly capture or import products, read product lists, or grant optional site access for selected media/documents.

## Data stored locally on your device

When you save, import or edit products, Custodarium stores the following in extension-origin IndexedDB/OPFS inside your browser profile:

- Product information you capture or enter: names, descriptions, brands, models, identifiers, selected variation attributes, prices, currencies, shipping, availability, retailer/seller names, source URLs, ratings and aggregate rating/review counts (individual reviews are not stored), specifications and capture/verified timestamps.
- Saved media and files: the chosen original-quality product image and any supporting documents or snapshots you select.
- Derived local data: thumbnails generated in your browser and local search/index or maintenance metadata.
- Your content: notes, folders, legacy tags, favourites, archive/trash state, manual product links, settings and optional sanitised static HTML snapshots (off by default).
- Import/export history and archive metadata needed to operate the local library.

This data remains on your device. If you use browser sync or device backup features outside Custodarium, those features are controlled by your browser/OS and are not operated by the developer.

## Browser permissions and site access

Custodarium requests only the permissions needed for user-initiated capture and local storage:

- **`activeTab` and `scripting`:** read the product or list page you explicitly invoke capture/import on after you click the toolbar action or start an import. There are no always-on content scripts and no background browsing access.
- **`unlimitedStorage`:** store a local product library whose images/documents exceed the browser's default extension quota. No remote storage is used.
- **Optional `http://*/*` and `https://*/*` host permissions:** not granted at install. They are requested only when you take a specific action that needs a selected media/document origin, a pasted product URL, or the narrow AliExpress domains used by the optional "Load AliExpress thumbnails & full details" action. You can decline.
- Media downloads omit browser credentials (`credentials: 'omit'`).

Custodarium does not request `host_permissions`, `cookies`, `history`, `tabs`, `downloads`, `webRequest`, `declarativeNetRequest`, `bookmarks`, `management`, `nativeMessaging`, content scripts, web-accessible resources or externally connectable messaging.

## Network activity

Custodarium has no extension-operated servers and does not send analytics, crash reports, usage statistics or heartbeat requests.

Network requests occur only as a direct result of your actions:

- reading the retailer product/list pages you choose to capture or import, using the permissions above;
- downloading the images or documents you select for saving, or fetching a public rating/product detail when you explicitly request it;
- loading images you view from the product source URL during a preview/capture flow, if your browser fetches them.

Custodarium's bundled code and static assets do not load remote executable code, remote scripts, remote fonts or remote styles. Its Content Security Policy restricts scripts and styles to the installed extension package.

Retailer access is read-only. Custodarium does **not** collect retailer passwords, cookies, session tokens, payment card details, billing/delivery addresses or order history, and does **not** perform cart, wishlist or account changes, place orders, or bypass CAPTCHA or authentication restrictions. Bulk list import uses the session you already have in your browser and only reads the pages you request.

## Export and import

You can explicitly export your library to a `.custodarium` archive from the dashboard. In v1, archives are standard ZIP/ZIP64 files that are **unencrypted** and may reveal saved products, notes, interests and files to anyone who can read the file. Keep exported archives private. SHA-256 checksums detect corruption, not authenticity.

Import reads only the archive file you choose in the file picker. Imported content is validated, sanitised where applicable and stored locally.

## Retention and deletion

- Local data remains in your browser profile until you delete it or remove the extension/browser profile.
- Moving a product to Trash hides it from active views; emptying Trash / "Delete all forever" permanently removes its records and unreferenced media locally. Shared assets are kept while another product still references them.
- Removing the extension, clearing extension data or deleting your browser profile may remove all local data. Local browser storage is not encrypted and is not a backup guarantee; browsers may evict non-persistent storage under disk pressure.
- Exported archives and downloaded files are controlled by you and remain wherever you saved them.

## What the developer does not do

The developer does not:

- operate a server that receives your library or browsing data;
- use or permit telemetry, tracking, analytics, advertising, profiling or affiliate-link rewriting;
- sell or transfer your data to third parties;
- require an account, subscription or cloud service to use the extension;
- share your data with retailers through Custodarium (you request pages directly from your browser).

## Security and reporting

Do not include passwords, cookies, payment details, delivery addresses, private retailer pages or private `.custodarium` archives in public issues. To report a security vulnerability privately, use the repository's GitHub private vulnerability reporting link in [`SECURITY.md`](SECURITY.md). There is no bug bounty program and no independent security audit is claimed.

## Changes and contact

Material changes to this policy will be committed to the public repository with an updated effective date before they apply to a new release. For privacy questions that do not contain sensitive personal data, open an issue at <https://github.com/attaloslife/custodarium/issues>. For sensitive reports, use the private security channel in [`SECURITY.md`](SECURITY.md).

See also [`docs/security/DATA_HANDLING.md`](docs/security/DATA_HANDLING.md), [`docs/security/PERMISSIONS.md`](docs/security/PERMISSIONS.md), and [`docs/release/STORE_SUBMISSION.md`](docs/release/STORE_SUBMISSION.md) for implementation details and store declarations.
