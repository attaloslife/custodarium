# Capture results — v0.2.0 universal/manual capture

**Date:** 2026-12-19
**Status:** automated tests and headless Brave fixture smoke test passed; live retailer/headed permission-prompt checks remain manual.

## Implemented scope

- **Universal extraction** (`src/retailers/universal/extract-page.ts`): self-contained page function injected via `activeTab` + `scripting.executeScript` after a toolbar click. Priority: JSON-LD Product → Microdata → Open Graph/meta → visible DOM → manual fields. Selected variation attributes are taken from variant-like URL parameters and visible select/radio controls; matching JSON-LD offers are chosen when values match. Canonical URLs preserve variant-defining query parameters.
- **Quick Save and Advanced Save** popup flow (`src/entrypoints/popup/`): preview of extracted fields/price/variation, duplicate notice without overwrite, Quick Save (chosen image only), Advanced Save page (`capture.html`) with editable fields, variation rows, a left-side **Possible thumbnails** panel (choose one displayed thumbnail; manual image URL add/remove), document candidates, and a **destination folder selector** with inline folder creation (saved transactionally as folder membership). The bottom Gallery images section was removed.
- **Local thumbnails** (`src/media/thumbnails.ts`): selected images generate a max-360px WebP thumbnail (quality 0.78) locally before saving into the `thumbnails` store; capture falls back to original images if decoding/canvas generation is unavailable, without failing the capture.
- **Manual capture fallback:** capture page opens with blank editable fields if no page data is loaded or extraction fails on a restricted page.
- **Single-item thumbnail chooser and folders:** the popup preview displays a Blob-fetched thumbnail with previous/next arrows and a counter (`1/N`) across detected image candidates; the Advanced Save thumbnail panel has no per-thumbnail Remove buttons (only one image is chosen/saved). Quick Save stores exactly the chosen image as primary/thumbnail and saves into the selected destination folder; the choice is carried into Advanced Save as the preselected primary image. The popup offers existing nested folder options (`No folder (Unsorted)` default) plus an inline **New folder** form (name + optional parent folder) that creates the folder locally and auto-selects it. Advanced Save has the same folder selector + inline New folder form and receives the popup-selected folder preloaded.
- **Bounded original media downloads** (`src/capture/fetch-asset.ts`): http(s) only, credentials embedded in URLs rejected, 50 MB per-item ceiling, streamed byte counting, MIME/type allowlists (HTML/SVG/video rejected), no direct remote `<img>` hotlinks (popup thumbnails are fetched with credentials omitted and displayed as local Blob object URLs). Selected images and documents are fetched concurrently (max 3) only after an explicit save click and optional-origin permission request.
- **Local persistence** (`src/capture/save.ts`): SHA-256 asset dedup, exact original Blob bytes, one chosen thumbnail image saved by the current capture UI (database retains legacy maximum-three capacity), documents stored separately as `document` links, completeness metadata with missing fields left absent, duplicate check inside the write transaction (no overwrite).

## Automated checks actually run

- `npm run typecheck` — passed
- `npm test` — **104 tests passed** (11 files: foundation, database, dashboard, notes sanitisation, extraction, capture, media/storage, Amazon, marketplaces, performance, bulk import)
  - Extraction tests use JSDOM fixtures for JSON-LD selected-variation offer matching, Microdata fallback, Open Graph/meta/DOM fallback, malformed JSON-LD recovery, missing price not invented, radio variation, video/data/unsafe-link exclusion and candidate bounds.
  - Capture tests use fake-indexeddb and a stubbed fetch to cover selection validation, max-three/primary rules, exact-byte saves, dedup across products, duplicate rejection/no-overwrite, partial-failure abort, metadata-only save, MIME/size/network validation and origin-pattern derivation.
- `node scripts/capture/e2e-brave.mjs` — headless Brave fixture smoke test passed all assertions:
  - Popup extracted fixture product (`Cordless Drill`, `129.90 EUR`, `colour: Red`, 3 image candidates, 2 document candidates).
  - Popup thumbnail chooser loaded the real thumbnail Blob, switched from `1/3` to `2/3` via the next arrow, created and auto-selected a new `Wishlist Picks` folder inline, and Quick Save stored only that chosen image with exact original bytes, one thumbnail and folder membership in IndexedDB with no console/flow errors.
  - Popup Advanced Save carried its selected folder into `capture.html` as the preselected folder. Advanced Save showed 3 thumbnail choices in the left panel (no bottom Gallery section), selecting the third thumbnail updated the single selected primary, and saving stored only that chosen thumbnail image plus the selected document and folder membership.
  - Reopening popup showed duplicate notice and did not overwrite.
  - Changing the fixture to `colour: Blue` and using Advanced Save selected 3 images (second marked primary), 1 document and the seeded `Imports` destination folder; saved exactly 3 image links + 1 document link + folder membership; verified exact bytes for `side.png` and `manual.pdf`; verified shared `main.png` asset was deduplicated across the two product records (4 unique assets total for 2 products); verified WebP thumbnails were generated for all 3 unique image assets (none for the PDF).
  - The e2e harness copies `dist/brave-mv3` and adds a **test-only** `host_permissions: ["http://127.0.0.1/*"]` so automation can bypass the real toolbar-click grant; the production manifest remains `activeTab` + `scripting` + optional runtime-requested host permissions with no install-time host access.
- Production manifest built, loaded and rendered popup/capture pages without errors when opened directly; popup shows the actionable restricted-page error/manual-capture fallback when no activeTab grant exists.

## Not verified yet (manual/next)

- Real retailer pages and live authenticated sessions (Amazon/AliExpress/eBay adapters are later milestones; universal extraction was tested on synthetic fixtures only).
- Headed Brave optional host-permission prompt flow on real image CDN origins (the logic was exercised in the e2e test with host permission pre-granted; the `browser.permissions.request` code path is invoked on save and requires a real user gesture in a headed browser).
- Library dashboard browsing of saved offline records (v0.3.0); saved data was verified directly in IndexedDB.
- Chrome/Firefox browser differences and accessibility/keyboard testing beyond basic semantic HTML/focus CSS.
