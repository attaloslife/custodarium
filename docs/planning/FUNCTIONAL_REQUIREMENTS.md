# Functional Requirements v1.0 — approved

## FR-01 Capture
Quick and Advanced Save, detect product pages, show preview, allow manual correction, selected variation only (different variants separate), universal fallback, duplicates, destination folders, capture completeness/error/retry. Manufacturer and industrial product pages included.
## FR-02 Product data
Name/description, brand/manufacturer/model/part number, SKU/ASIN/EAN/UPC where found, retailer/marketplace/seller, original and canonical URLs, selected variation, captured original-currency price/discount, shipping when accessible, capture-time availability, capture date, dimensions/weight, compatibility and sectional technical specifications. Aggregate product rating with source scale and review/rating count separate; never mix seller feedback with product rating. Missing fields remain absent, not invented.
## FR-03 Images and documents
Download actual original-quality image files locally: current UI lets the user choose **one thumbnail image per product** (popup/import/Advanced Save); the database retains legacy maximum-three capacity for compatibility. No re-encoding original assets. Correct variant association, selection/primary, thumbnail cache, offline preview, asset dedup (SHA-256), downloads and failed-media indicator. Accessible datasheets/manuals/drawings and user attachments separate. No videos. Optional sanitised static snapshot, default off.
## FR-04 Bulk
Read-only discovery and selective import of accessible wishlist/cart/saved-for-later/watchlist/list, browser bookmarks, pasted URLs. No manual visiting each item. Preview, pagination/infinite scroll when feasible, enrichment, existing session, optional list-to-folder (choose an existing folder or create one during import), dedup, persistent bounded queue, progress/pause/resume/cancel, partial report, retry. Never mutate retailer account.
## FR-05 Organisation
User-defined nested folders without arbitrary depth limits, move/rename/icon/colour/drag/drop, moving products between folders without copying records (Move to folder and drag replace the previous folder by default), explicit multi-folder assignment from product detail when a user intentionally wants the same record in more than one folder, bulk operations, Favourites/Unsorted/Archive/Trash, restore and permanent deletion.
## FR-06 Personal data
Edit/archive, rich-text notes (bold/italic/underline/strike/headings/lists/links), favourites, personal statuses, original URL, manual equivalent retailer links, explicit merge duplicate records. Tags UI was removed at the project owner's request (legacy data retained). **No custom fields or automatic full version history in v1.**
## FR-07 Offline discovery
Global/folder search name/description/specs/notes/model, combined filters (retailer/brand/price/currency/date/status/completeness), sorts, saved filter presets where practical; no implicit currency conversion.
## FR-08 Dashboard
Dedicated tab, folder sidebar, default grid plus table view, multi-select, full product detail tabs, compare, keyboard/context operations, resizable cards/columns, light/dark/system, settings/backup/storage. No new-tab page replacement or always-on sidebar.
## FR-09 Portability
Full/folder/selected records `.custodarium` with local original images/docs, notes, tags, folders, product links and settings for full backup; merge/replace/import into folder, conflict resolution, checksums, cross-browser/OS and open readable JSON/ZIP format. CSV/JSON simple exports supplementary.
## FR-10 Offline/storage
Full offline access/edit/search/compare/export/import, quota/storage display, configurable application storage budget (default 1 GiB, presets 1/2/5/10 GiB/Unlimited, footer used-of-budget display, warnings at 80%/95%, new saves/imports blocked at the limit without deleting existing data; budget preserved in archives), no artificial item cap, storage failure warning, safe orphan cleanup, backup reminder, browser profile loss warning.
## FR-11 Browser integration
Brave→Chrome→Firefox, popup/optional context menu/shortcuts/notifications, minimal permissions, no mandatory registration, cloud or telemetry.
## FR-12 Linked records and rating
Distinct records across sellers. User may manually link equivalent products. Offline side-by-side specs/price/shipping comparison; only compare additive prices within same original currency. Normalize 5-star rating scale; weighting only from genuine comparable counts; disclose sources, missing populations and potential overlap; no individual reviews stored.
## FR-13 Revisit updates
When naturally opening previously saved product, lightweight check, diff, Update All/Review Changes/Keep Original/Dismiss. No unattended overwrites, removal of old assets, missing field replacing good data, or altering personal notes/folders/tags. No price/stock tracking background tasks v1.
## FR-14 Localisation
English first, Turkish after; no automatic original-currency conversion.
## Future only
Automatic price/stock tracking/history/alerts, seller matching, advanced comparison, conversion, encrypted archives/database, scheduled/incremental backup, sync/cloud/shared libraries, AI categorisation/extraction, review analysis, more languages, side panel, more retailer adapters.
