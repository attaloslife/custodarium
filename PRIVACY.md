# Privacy Policy - pre-release implementation summary (not published/audited)

**Status:** pre-release summary matching the v0.9.5 codebase; not independently audited and not a substitute for legal/store-policy review before publishing.

Custodarium is a local-first browser extension that stores shopping/product information, notes, selected original images, documents, optional sanitised static snapshots, folders and links in the user's browser profile (IndexedDB/OPFS). It does not require an Attalos account, backend, telemetry, remote analytics, advertising, affiliate-link rewriting or automatic cloud storage.

- **Data stored locally:** product metadata, specifications, original downloaded media/documents, thumbnails, notes/folders/tags/links, optional inert sanitised HTML snapshots, settings and archive/import metadata. No individual reviews are stored.
- **Site access:** product pages/lists are read only after explicit user action (toolbar click, Advanced Save, import start or explicit optional-host-permission consent) using `activeTab`/`scripting` and narrowly requested optional `http/https` media origins. Media fetches omit credentials. No retailer passwords, cookies, payment data, delivery addresses, order histories or general browsing history are intentionally collected; no cart/wishlist/account mutations or purchases are performed.
- **Network:** no telemetry/analytics or extension-service backend requests. Network access occurs only for user-authorised retailer page/list reads and selected media/document downloads during capture/import; archive/snapshot/compare/revisit operations work offline.
- **Export:** users may explicitly export their local library as `.custodarium` archives. Archives are **unencrypted** in v1 and can reveal saved interests, notes and files; SHA-256 checksums detect corruption, not authenticity. Users should keep archives private.
- **Deletion/retention:** deleting products/assets/Trash removes local records/media (reference-safe); removing the extension or clearing the browser profile can delete all local data. Backup reminder/Archives export is provided.
- **Permissions:** minimal manifest permissions (`unlimitedStorage`, `activeTab`, `scripting`, optional `http/https` host permissions) are documented in `docs/security/PERMISSIONS.md`.

See `docs/security/SECURITY_REVIEW.md` for v0.9.5 security/privacy hardening evidence, `docs/security/DATA_HANDLING.md` for data lifecycle, and `docs/release/RELEASE_CHECKLIST.md` for remaining pre-beta/store-policy tasks.
