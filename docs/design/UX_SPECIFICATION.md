# UX Specification — approved baseline
**Popup:** Quick Save, Advanced Save, already-archived/diff notice, shopping-list import, actionable failures; no heavy app loading.
**Advanced Save:** editable product preview, selected variation, destination folder, **1 primary image default + user selection for maximum 2 extra**, separate document selector, duplicate/completeness indicators.
**Library dashboard:** dedicated tab (not browser new-tab replacement), collapsible/resizable nested folders, default grid, table view toggle, search/filters/sort, multi-select, favorites/unsorted/archive/trash, import/export/settings, local storage.
**Product detail:** Overview, Specifications, Documents, Notes (safe rich text), Linked, optional Snapshot (v0.9.0: sanitised inert HTML preview, snapshot default setting, download/remove); original source and captured timestamp.
**Bulk wizard:** Discover → Select → Destination/dedup → Queue progress/pause/cancel/resume → Report/retry. Import is always read-only to retailer collections.
**Compare:** side-by-side offline archived products/linked stores, difference highlights, original-currency price/shipping, transparently sourced aggregate rating. Reachable from dashboard multi-select (2+ selected products) and the product-detail Linked tab; implemented in v0.8.0 without currency conversion or merging linked records.
**Revisit diff:** Update All, Review Changes, Keep Original, Dismiss; no automatic destructive update. Implemented in v0.9.0 in the popup on naturally revisiting an already-archived product page, with local-only checks and protected notes/folders/tags/links/assets.
**Import/export:** full/folder/product archive selection; merge/replace/import into folder; explicit replace confirmation and prior backup offer.
**Settings:** language, theme system/light/dark, density/card sizing, site permissions, backup reminders, logs, storage maintenance.
**Quality:** keyboard navigation, responsive layouts, visible focus, virtualised large lists, lazy loading, thumbnails, no unprompted new tabs/sidebar. Empty/error states for no products, blocked hosts, missing assets and low disk quota.
**Brand:** Custodarium by Attalos; proposed tagline “Preserve what you discover.” Final icon, trademark and legal font licence unresolved.
