# Dashboard results — v0.3.0 offline library dashboard

**Date:** 2026-12-19
**Status:** unit tests and headless Brave dashboard smoke test passed; large-library performance targets remain unbenchmarked.

## Implemented scope

- Dedicated full-tab dashboard (`dashboard.html`) reading/writing only local IndexedDB (`src/entrypoints/dashboard/`, helpers in `src/dashboard/`).
- **Sidebar:** collapsible nested folder tree, counts, system collections (All products, Favourites, Unsorted, Archive, Trash), resizable sidebar with pointer/keyboard separator, create/rename/delete folders (deleting moves children up and keeps products).
- **Collections and discovery:** offline token search across product fields, notes and specifications; retailer filter; sorting by newest/oldest/name/retailer/updated; virtualised **grid** and **table** views with scroll windowing and thumbnail-cached primary image display. Grid cards show a rating badge (e.g. `★ 4.7/5 (1,234)`) over the image when rating data exists. (The list view was removed at the project owner's request; see decision log.) Archived products are hidden from active folders/Favourites/Unsorted views and shown in Archive until unarchived.
- **Thumbnails:** grid cards and table-view Name cells use stored WebP thumbnails (max 360px, quality 0.78) generated during capture; existing assets without thumbnails lazily generate and cache one in the background, falling back to the original Blob if generation is unavailable. Table thumbnails are 30px and fit inside the existing 46px row height.
- **Storage visibility:** footer shows the exact local library size (original-quality files + thumbnails), including a breakdown when files are in Trash or unreferenced, alongside browser-reported storage usage of the reported quota and percentage; warns at >=80% / >=95% browser usage and shows a persistent local-only backup reminder (browser profile removal/clearing deletes data; archive export planned for v0.7.0). Browser-reported storage comes from `navigator.storage.estimate()` and may include IndexedDB LevelDB logs/tombstones/space awaiting browser compaction after deletions (documented in the footer tooltip). It can rise after imports/deletions even when the exact library size returns to 0 B; Chromium compacts it asynchronously.
- **Multi-select and bulk actions:** favourite, archive, move to trash, **Move to folder** (replaces the product's previous folder; includes **No folder (Unsorted)** destination), restore and permanent delete (confirmation required); select all shown/clear selection. Drag-and-drop works from product cards/table rows onto **all sidebar targets**: folders (move), Favourites (favourite + unarchive + restore if trashed), Unsorted (clear folder + unarchive + restore), Archive (archive + restore if trashed), Trash (move to trash). Product detail **Folders** checkboxes allow intentional multi-folder membership for the same record (checking adds a link without copying; unchecking removes that membership). Bulk Unfavourite/Unarchive were removed (detail toggles remain).
- **Trash:** when Trash is open, a **Delete all forever** button permanently deletes all trashed products (with confirmation and reference-safe media cleanup); disabled when Trash is empty.
- **Table view:** Name column includes the 30px cached thumbnail (46px row height kept); column order is Select · Name · Retailer · Price · **Rating** · **Captured**, with rating and rating count shown (e.g. `4.7/5 (1,234)`, no flags column); products without rating show `—`.
- **File size visibility:** Documents show `File size: <size>` per stored asset; the footer storage tooltip explains that usage includes original-quality files, thumbnails and browser IndexedDB overhead (originals are not recompressed).
- **Dialog accessibility:** product detail dialog and folder modal trap Tab/Shift+Tab focus inside, autofocus a sensible control, close on Escape and restore focus to the previously focused element.
- **Product detail dialog:** Overview (saved Blob-backed thumbnail shown in the product-detail header beside the name and Close button, edit core fields, favourite/archive/trash/restore/permanent delete, folder membership, captured metadata/completeness), Specifications (add/delete), Documents (local download/remove), Notes, Linked (open/unlink/link independent records) and Snapshot placeholder. The separate Gallery tab and all Tags UI (detail Tags section, dashboard Tag filter, card tag chips) were removed at the project owner's request; legacy data can remain in the database.
- **Safe rich-text notes:** toolbar formatting plus HTML allowlist sanitisation (`src/dashboard/sanitize.ts`) that strips scripts/styles/iframes/media/forms, all attributes/event handlers, and only permits `http(s)`, `mailto` and `tel` links with `noopener noreferrer`; paste is inserted as plain text; saved preview renders only sanitised HTML.
- **Storage indicator** in the dashboard footer combining an exact library file-size measurement from IndexedDB (`assets` + `thumbnails`) with `navigator.storage.estimate()` quota usage; no network requests or telemetry. Safe startup maintenance (`cleanupOrphanedData`) removes any unreferenced blobs/thumbnails and broken relationship rows without deleting products (including Trash), folders, tags, settings or import history.

## Automated checks actually run

- `npm run typecheck` — passed
- `npm test` — **103 tests passed** (11 files)
  - `tests/dashboard.test.ts`: collection routing, counts, search across tags/notes/specs, multi-token search, filters, sorting, folder tree depths/orphans, virtual window bounds.
  - `tests/notes-sanitize.test.ts`: formatting preservation, XSS/script/event/iframe/media stripping, unknown-tag unwrapping, link protocol allowlist, plain-text conversion.
  - `tests/media-storage.test.ts`: thumbnail dimensions/failure handling, byte formatting, storage warning/critical/unknown thresholds and backup reminder.
  - `tests/performance.test.ts`: 10,000-product search-index build, targeted/broad search, sort and virtual-window check (see `docs/testing/DASHBOARD_PERFORMANCE.md`; measured 35.7 ms index build, 6.5 ms targeted, 17.5 ms broad on 2026-12-19).
- `npm run build` / `npm run build:brave` — passed (351 kB total extension).
- `node scripts/dashboard/e2e-brave.mjs` — headless Brave production build with seeded IndexedDB records; all assertions passed:
  - Initial grid showed 3 active products with expected sidebar counts and a real Blob image loaded (1×1 PNG data).
  - Search for note text (`dimmable`) narrowed to 1 product; clearing restored 3.
  - Tools folder filtered to its 1 assigned product; Grid and Table toggles rendered 3 cards/rows and no List toggle remains.
  - Bulk **Favourite** on Multimeter updated the Favourites collection to 2 products.
  - Moving items out of **Unsorted** verified through all three paths: product-detail folder checkbox, bulk **Move to folder**, and drag-and-drop from a product card onto the Tools folder; Unsorted counts/listing updated immediately after each move.
  - Explicit multi-folder membership verified from product detail: checking Cordless while Old Clamp was already in Tools gave Old Clamp two memberships (`f1`+`f2`) with both folder counts showing it, still one product record. Dragging Old Clamp from the parent folder **Tools** onto **Cordless** then moved it: Tools count dropped 3→2, Cordless stayed 1, and IndexedDB showed only the `Cordless` membership for Old Clamp.
  - Grid view showed the rating badge `★ 4.7/5 (1,234)` on the rated card.
  - Table view showed columns in order Price → Rating → Captured, rating cells (`4.7/5 (1,234)` for the rated item, `—` for unrated), no `Flags` column/Archived text, and no bulk Unfavourite/Unarchive buttons.
  - Dragging products onto every sidebar collection worked: folder → Archive archived it and hid it from the folder view; Archive → folder unarchived and moved it; folder → Unsorted cleared folder membership; Unsorted → Favourites favourited it; Favourites → Trash trashed it; Restore brought it back active. (Real-browser drop compatibility fix: drag sources set `effectAllowed = 'move'` to match sidebar `dropEffect = 'move'`.)
  - Documents tab displayed original file size labels; Overview showed the saved thumbnail image loaded from Blob and no Gallery tab or Tags UI/filter was present; bulk **Move to folder** to **No folder (Unsorted)** removed Old Clamp from Cordless in both UI and IndexedDB; bulk still has Move to folder only (no Add to folder/Remove from folder buttons).
  - Detail dialog and folder modal trapped Tab/Shift+Tab within the dialog, autofocused their controls, closed on Escape, and installed focus trapping without errors.
  - **Delete all forever (4)** in Trash permanently removed all 4 products plus their assets, product-asset links, notes and specifications after confirmation; counts dropped to 0.
  - Created folder `Garden` through the modal.
  - Product detail opened with tabs; edited name saved and updated the dialog title.
  - Overview saved thumbnail loaded from stored Blob; Documents tab listed `manual.pdf`; Linked tab showed linked `Workshop Lamp`.
  - Saved a hostile note payload (`<script>`, `<img onerror>`, `javascript:` link); preview contained `<strong>note</strong>` with no script/img/javascript and `window.__xss` undefined. Chrome logged only the expected CSP blocking of the intentionally injected editor markup before saving; no unexpected console errors.
  - Verified Tags UI/filter removal; restored trashed `Old Clamp` from Trash; All products count became 4 and Trash 0.
  - Verified lazy real-browser thumbnail generation from a seeded PNG into the `thumbnails` store, 30px thumbnails rendered in all 3 table rows without increasing the 46px row height, and footer text showing exact `Local library: <size> stored (...)` plus `Browser-reported storage: <used> used of <quota>` and the backup reminder. After **Delete all forever**, the footer updated to `Local library: 0 B stored (0 files, 0 thumbnails)` while retaining browser-reported quota usage.
- Regression: `node scripts/capture/e2e-brave.mjs` — see `docs/testing/CAPTURE_RESULTS.md`; re-run after final v0.3.0 build.

## Not verified yet / known limitations

- 10,000-product search/dashboard performance budgets were not benchmarked in this pass (virtualisation and search-index helpers are in place; still unmeasured).
- Dashboard product overview displays the saved original thumbnail (Blob-backed); cards use stored thumbnails. Thumbnail generation still needs a large-library benchmark before performance targets can be claimed.
- No import/export, settings screen, backup workflow, comparison view, revisit-diff or snapshot capture in this milestone (later versions); the backup reminder is informational only until v0.7.0 archive work.
- Dialog focus trapping/Escape handling was added; a full screen-reader and keyboard navigation audit of the rest of the dashboard remains for hardening.
