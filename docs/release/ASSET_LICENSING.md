# Branding, font and asset licensing review (pre-beta)

**Date:** 2026-12-29
**Status:** technical provenance audit complete; legal/trademark sign-off remains an owner/external gate. This document records facts found in the repository and does not constitute legal advice or trademark clearance.

## Project branding assets

| Asset group | Location | Provenance and licence finding |
|---|---|---|
| Vector masters (symbol, horizontal/stacked, colour variants) | `assets/branding/*.svg` | Approved Custodarium concept reconstructed as editable vector geometry in this repository (initial branding commit `283f9fe`). Project-owned artwork distributed under the repository's Apache-2.0 licence, subject to trademark sign-off below. |
| PNG exports and extension icons | `assets/branding/icon-*.png`, `public/icon/{16,32,48,128}.png` | Exported from the project SVG masters with `assets/branding/export_png.py`; no third-party icon font, stock icon or retailer mark is embedded. |
| Documentation/runtime logo copies | `public/branding/*.svg` | Copies/variants of the project masters above; no external assets. |
| Store promotional screenshots | `docs/release/store-assets/01-library-grid.png`, `02-product-detail.png`, `03-compare.png`, `04-archives.png`, `05-table-view.png` | Generated 2026-12-28 and regenerated 2027-01-02 by `scripts/release/capture-store-screenshots.mjs` (1280x800 PNGs) from synthetic demo data and local extension UI only; the 2027-01-02 refresh shows the configurable 1 GiB-default storage budget footer readout and Storage limit selector. Product art is drawn procedurally on canvas; no private retailer pages, user libraries, retailer logos or third-party photographs are used. Re-run the script after `npm run build:brave` to regenerate. |
| Store promotional tiles | `docs/release/store-assets/promo-small-440x280.png` (440x280, 11,381 bytes), `docs/release/store-assets/promo-marquee-1400x560.png` (1400x560, 31,326 bytes) | Generated 2026-12-29 by `scripts/release/generate-store-promo-assets.mjs` with headless Brave from the project-owned `assets/branding/logo-horizontal-dark.svg` master, tagline `Preserve what you discover.` and background `#073333`. Rendered with system fallback `Arial, Helvetica, sans-serif` (no font file distributed); the script loads only local inline SVG/HTML with no external network requests, retailer pages, third-party marks or real user data. Re-run with `node scripts/release/generate-store-promo-assets.mjs` after changing the logo/tagline. |
| Public website assets | `site/assets/branding/*.svg`, `site/assets/icon-{32,48}.png`, `site/assets/screenshots/*.png` | Local copies of the project-owned branding masters/icons and the five synthetic 1280x800 store screenshots above for the static `site/` website (see `docs/release/WEBSITE.md`). The site uses system fonts and project-authored inline SVG icons only; no third-party icon packs, fonts, scripts, trackers, remote assets, retailer marks or user data. `scripts/release/check-site.mjs` verifies copies match their sources/dimensions. |

Brand usage constraints (colours, clear space, no stretching/recolouring) remain in `assets/branding/BRAND_GUIDELINES.md`. Visual review of the generated icons before store submission remains an owner/design check.

## Fonts

- No font binary files (`.ttf`, `.otf`, `.woff`, `.woff2`) are committed under `src/`, `public/` or `assets/`.
- The packaged extension uses the system fallback stack `Arial, Helvetica, system-ui, sans-serif`; the SVG wordmark likewise references `Arial, Helvetica, sans-serif` as text geometry rather than embedding a font file.
- No proprietary Attalos or third-party font is redistributed in the extension package or store assets. Rendering therefore depends on fonts already present on the user's system/browser.

## Third-party code and marks

- Runtime dependencies bundled into extension builds are Dexie 4.4.7 (Apache-2.0), fflate 0.8.4 (MIT) and Preact 11.3.0 (MIT); full licence texts are reproduced in the generated [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) (`node scripts/release/generate-third-party-notices.mjs --check`).
- Development/build dependencies are listed in the same notice and are not shipped inside the extension zip.
- Retailer names (Amazon, AliExpress, eBay and future adapter names) appear only as textual interoperability labels. No retailer logos, trademarks, product photography from third parties, unlicensed SVG icon packs or copy from retailer pages are committed to the repository; tests use synthetic fixtures.

## Remaining owner/external sign-off before store submission

- [ ] Confirm Custodarium/Attalos name and symbol trademark availability/clearance in intended launch jurisdictions.
- [ ] Confirm ownership/assignment of the project branding and any contributor/design inputs.
- [ ] Visual icon/brand review at 16/32/48/128 px and review of final store listing assets (5 synthetic 1280x800 screenshots and 2 project-owned promo tiles at 440x280 / 1400x560 are prepared and await owner review).
- [ ] Confirm store listing copy uses only permitted third-party names in a nominative/descriptive way and does not imply retailer endorsement.
- [ ] If any new asset (font, logo, screenshot with third-party content or promo artwork) is added later, record its source and licence here before submission.

No claim of registered trademark status or completed legal clearance is made until the owner records that sign-off.
