# Manual and real-world verification playbook (pre-beta)

**Date:** 2026-12-28 (release-prep updates 2026-12-29: 2 project-owned promo tiles prepared; isolated extension-target heap/extension-process measurement recorded for empty/2-product states; MV-01 human Narrator/zoom/contrast/reduced-motion session completed by the project owner; 2026-12-31: partial live AliExpress wishlist fallback evidence recorded, lazy-loaded wishlist scroll scan implemented, its early-stop fix applied after a 41-item live follow-up report (owner reported the fixed scan works live on 2027-01-01), a smoother bottom-probing refinement added, and the owner reported on 2027-01-01 that the refined scan is much better live (scroll-restore/import confirmation and wider matrix remain open)
**Status:** ready-to-run human release gates for the prepared `v1.0.0-beta.1` candidate (2026-12-28). None of the items below are completed by the automated/headed benchmarks alone; record results only after actually running them. **MV-01 note:** an assisted automated walkthrough (`scripts/hardening/mv01-walkthrough-brave.mjs`, results in `docs/testing/HARDENING_RESULTS.md`) passed its machine-checkable checks on 2026-12-28, and the human Windows Narrator/Brave/zoom/contrast/reduced-motion session below was completed on 2026-12-29 (recorded in the MV-01 section and sign-off table); this is a scoped walkthrough result, not a claim of complete WCAG or cross-AT/browser coverage. MV-02..MV-06 remain open. Associated tracker issues: #3/#5 (storage/heap), #4 (archive/browser/OS), #8 (live retailers), #10 (release/store-policy/accessibility). The beta candidate packages, release notes, store submission packet, privacy policy, 5 synthetic store screenshots and 2 promo tiles are prepared but not published/tagged; isolated extension-target heap/process results complement but do not replace the remaining human/real-library gates below.

Use only disposable test profiles or synthetic/fixture data unless a gate specifically says to use your own library, and never attach private retailer pages, credentials, cookies, personal libraries or unlicensed screenshots to issues, commits or releases.

## Evidence recording rules

- Record browser name/version, operating system, screen-reader/zoom tooling/version (if applicable), date, tester and pass/fail for every step.
- For failures, include a minimal synthetic repro, expected vs actual result, console/extension error text if safe, and whether local data/archives were affected.
- Do not mark the parent item in `docs/release/RELEASE_CHECKLIST.md` complete based on the synthetic automated benchmarks; link the recorded human result.
- Do not collect or request retailer passwords, cookies, session tokens, payment data, addresses or private shopping lists from other people.

## MV-01 — Manual accessibility, assistive-technology, zoom and keyboard walkthrough

**Covers:** manual screen-reader/assistive-technology/zoom gate (issue #10). Automated AX-tree, contrast, reflow and keyboard checks are already recorded in `docs/testing/HARDENING_RESULTS.md`; this is the human usability pass.

**Environment:** Brave (and Chrome where testing store builds) with NVDA on Windows and/or VoiceOver on macOS/Linux Orca; include at least one 200% browser zoom pass and one 400%/320 CSS px pass.

**Assisted/automated pre-check (2026-12-28, not a substitute for the human steps):** `node scripts/hardening/mv01-walkthrough-brave.mjs` ran against the production `dist/brave-mv3` (fresh profile) and a temporary fixture-host-permission copy for synthetic fixture pages: 173 checks passed, 28 audited page states / 491 interactive controls with 0 AX/contrast issues, keyboard-only popup Quick Save (thumbnail cycle, folder toggle, Enter), keyboard-only Advanced Save (validation error then save), keyboard-only import, dashboard bulk/compare/folder modals/detail tabs/roving focus/nested lightbox focus trap/archive invalid-import alert/trash native-confirm cancel+accept, 36 zoom state checks at 640x400 and 320x640 (0 document overflow, 0 clipped/offscreen dialog controls; table header/rows share a keyboard-scrollable container), forced-colors emulation on 6 states (Canvas/CanvasText/ButtonText/Highlight tokens, borders, selected and focus outlines), dark contrast on 6 newly populated states, reduced-motion on 4 open-modal states, 5 native confirm dialogs observed via CDP, and 0 page/console errors. Real screen-reader speech/reading order/announcement quality, native browser permission-prompt cancellation (unit coverage only in `tests/quick-save.test.ts`), physical 200%/400% browser/OS zoom and actual Windows High Contrast theme review remain for the human session.

1. Load the production unpacked build (`dist/brave-mv3`) or beta-signed build in a fresh profile. Confirm the extension name/icon/description and no host permissions are granted at install.
2. Open the toolbar popup on a synthetic product fixture page; use screen reader browse/focus mode: confirm header, version, status and each button/select/field announce meaningful names/roles/states; verify candidate-image previous/next controls and folder select are understandable; verify errors/status messages are announced.
3. Run keyboard-only Quick Save and Advanced Save on the fixture page: Tab order reaches all controls, Enter submits, focus is visible, errors announce, and closing/back navigation returns focus/popup behavior sensibly. For permission prompts, note what the user is asked and that cancelling does not save partial data.
4. Open the dashboard: navigate sidebar collections/folders, search, view toggle, selection bulk bar, product detail tabs, folder dialog, folder rename/delete dialog, compare modal, archive modal, snapshot preview/settings and trash/delete confirmation using screen reader only. Confirm dialog titles/descriptions are announced, focus stays trapped in dialogs, Escape closes and focus returns, tables/card images have sensible accessible names, and no essential information is conveyed only visually.
5. At 200% zoom and at 320 CSS px width, re-check popup/capture/import/dashboard dialogs and long modal content: no clipped controls, no lost actions, no horizontal page scrolling except intentional table/canvas regions, readable text at zoom.
6. Review reduced-motion preference, light/dark scheme and high-contrast/forced-colors mode if available; record any unreadable state or missing focus indicator.

**Result template:** `Date | OS | Browser | AT/version | Zoom | Steps 1-6 PASS/FAIL + notes | Tester`.

**Human session result (2026-12-29) - PASS (project owner, self-reported):** Windows 11 Pro `10.0.26200`, Brave `159.1.101.63`, Windows Narrator `10.0.26100.8972`, disposable Brave profile, production unpacked `dist/brave-mv3` (`v1.0.0-beta.1`), synthetic local fixture pages served on `127.0.0.1`/`localhost` (no retailer pages, credentials or personal data). Steps 1-6 completed:
- Popup, Quick Save, library/grid/table, bulk bar, product-detail tabs, thumbnail lightbox, New folder, rename/delete folder, Compare, Archives, Snapshot remove-cancel and Trash/restore/permanent-delete dialogs were navigated with Narrator and keyboard; user reported content and controls were read correctly and all dialogs/keyboard flows worked.
- Advanced Save capture page and saved library detail were read line by line and the save completed; native optional host-permission prompt was also announced on a later attempt.
- **Observation (browser UI, not extension UI):** on the first native host-permission prompt, Narrator did not announce the Brave permission bubble automatically; the user reached Allow/Deny by Tab. Allow and Deny were exercised; denying returned to the page/product with no partial-save reported (unit coverage in `tests/quick-save.test.ts` verifies denied saves do not persist partial data). The prompt is Brave's native browser UI and outside extension control; this is recorded as an assistive-technology/browser observation rather than a Custodarium defect.
- **Zoom/reflow:** physical browser zoom at **200%** and **400%** tested across popup, dashboard, detail/lightbox, dialogs and capture flow; user reported everything remained readable with no clipped/unreachable controls or unintended page scrolling.
- **Colour/motion:** light and dark schemes, **all four Windows contrast themes**, and disabled animation effects (`prefers-reduced-motion`) were tested; user reported all readable with no missing controls or focus issues.
- **Scope:** Windows Brave + Narrator + synthetic fixtures only; Chrome/Firefox, macOS/Linux, other screen readers and real-library data are not covered by this result.

## MV-02 - Real user photo-library responsiveness review

**Covers:** real-photo-library responsiveness and synthetic-benchmark limitation (issues #3/#10). Automated evidence: `scripts/hardening/benchmark-image-dashboard.mjs` (2,000 synthetic JPEG/WebP products, 1440-320 px, 13/13 checks in Brave 159 + Playwright Chromium 147).

**Environment:** your own real library or a disposable copy with at least several hundred products containing genuinely varied downloaded product photos/documents (mixed JPEG/PNG/WebP, sizes, some missing/large images), on the reference-class machine if possible. Do not commit the library or private screenshots.

1. Export/back up the test library first; note product/asset counts and total exact library size from the dashboard footer.
2. Open dashboard fresh and record time to first usable grid, visible thumbnail decode/broken count, horizontal overflow at 1440, 1024, 820, 640 and 320 px widths, and whether visible cards stay bounded while scrolling top/middle/bottom.
3. Exercise scroll to mid-library, live window resize across the 820 px breakpoint, search with an image-only query/clear, table mode at desktop and 320 px, product detail header lightbox, folder switching, compare and archive modal open/close. Note stutters, memory growth or stuck spinners.
4. Confirm no missing thumbnails are replaced with misleading images, no horizontal scrollbar appears, and CPU/memory settle after leaving dashboard idle. Record browser task-manager/OS figures if available and note if it is a whole-process bound.
5. Repeat briefly in a second browser (Chrome beta build or Firefox when supported) if available.

**Result template:** `Date | OS | Browser | Products/assets/size | Device | Step 2-5 PASS/FAIL + timings/notes | Tester`.

## MV-03 — Cross-OS, Firefox, branded-Chrome and real-user archive round trips

**Covers:** manual cross-OS/real-data archive gate (issue #4). Automated headed 4.06 GiB Brave 159 + Playwright Chromium 147 round trips and bounded 1,000-entry benchmarks are recorded in `docs/testing/HARDENING_RESULTS.md`; branded Chrome 159 ignores `--load-extension`, so runtime load must be manual or store-distributed.

Run the relevant matrix rows, recording exact OS/browser versions:

1. **Branded Chrome (Windows/macOS/Linux):** build `dist/chrome-mv3` with Node 22 (`npm run build`), load `dist/chrome-mv3` manually via `chrome://extensions` → Developer mode → Load unpacked, and confirm the extension opens popup/dashboard/capture/import without CSP/service-worker errors. Repeat with the packed `dist/custodarium-<version>-chrome.zip` if store/policy testing requires. (Command-line `--load-extension` is not expected to work on branded Chrome 137+.)
2. **Cross-OS (macOS and/or Linux) Brave:** fresh profile, load production build, capture a synthetic fixture product (with chosen image + document), add note/folder/snapshot/link, export full archive, compute SHA-256, import into a fresh profile (merge), and verify counts, folder membership, notes, sanitised snapshot, linked records, original bytes/SHA-256 and no checksum mismatches.
3. **Firefox (only when Firefox support is implemented/claimed):** load the built Firefox target if present; otherwise record "not supported in beta" and do not claim compatibility. When testing, repeat full export/import with a synthetic library and check that archives from Brave/Chrome import and export losslessly.
4. **Real-user multi-GB archive:** using a disposable backup of real library data or an exported synthetic >4 GiB archive (see `scripts/hardening/benchmark-archive-multigb-brave.mjs` for the synthetic method), export/import across at least two environments/browsers; record archive bytes, peak memory if observed, elapsed time, checksum validation result and any failure/recovery. Never upload the archive.
5. Verify partial exports (selected folder/products), replace-import confirmation/full-backup prompt, unencrypted-archive warning visibility, and recovery after cancelling or selecting an invalid file.

**Result template:** `Date | OS | Browser/build | Archive size/SHA-256 (if synthetic/redacted) | Steps PASS/FAIL + notes | Tester`.

## MV-04 — Live signed-in/regional retailer verification

**Covers:** live Amazon/AliExpress/eBay verification and documented fallbacks (issue #8). Automated evidence is synthetic-fixture only plus earlier user-reported Amazon smoke; do not claim full compatibility from this playbook until rows are filled.

For each retailer and each row, use your own account/session only if you choose to; never share credentials/cookies or automate CAPTCHA/auth bypass. Prefer synthetic or non-sensitive test items and record only retailer/domain/page type/fields/fallback/date.

| Retailer | Rows to verify (at minimum) | Expected read-only behavior |
|---|---|---|
| Amazon | Product page capture (selected variant + price/rating/specs/original image); wishlist import; cart; Saved for Later; at least one regional domain; missing-price/product-unavailable and blocked/rate-limited page fallback | Product saved once, variant preserved, selected image only, missing fields omitted (never invented), list preview/select/import dedup and fallback documented; no cart/wishlist/order mutation or CAPTCHA bypass |
| AliExpress | Product page capture; wishlist/cart discovery; list-card metadata fallback when product fetch is redirected/blocked; optional "Load AliExpress thumbnails & full details" permission flow; current reviewer DOM/rating extraction | Preview works before optional permission; permission requested only on explicit click; rating/price merged only when present; fallback saves visible metadata without inventing values; no account mutation |
| eBay | Product/variation capture; watchlist/cart import; auction vs fixed-price condition/availability/seller fields; seller feedback is not stored as product rating; missing/blocked page fallback | Variation canonical URL preserved, condition/seller extracted, product rating missing when only seller feedback exists, no watchlist/cart mutation |

For each row record: `Date | Retailer/domain/region | Browser | Page type | Result/fields captured | Fallback observed | Privacy/read-only check | Tester`. Add any required extractor/fallback fixes with synthetic regression tests; do not commit live private pages.

**Observed partial evidence (2026-12-31, project owner self-reported; Windows 11 Pro, Brave, real signed-in AliExpress wishlist):**

| Date | Retailer/domain/region | Browser | Page type | Result/fields captured | Fallback observed | Privacy/read-only check | Tester |
|---|---|---|---|---|---|---|---|
| 2026-12-31 | AliExpress (wishlist; region not recorded) | Brave 159 (unpacked `dist/brave-mv3`) | Wishlist import, 17 items; owner reports further cards lazy-load on scroll | First attempt: 12 imported, 5 failed with `Could not extract product information: Product name is required.` | After expanding list-card metadata fallback to extraction failures and reloading: re-run of remaining 5 reported `5 succeeded, 0 skipped (already in library), 0 failed.` Those 5 were saved from visible list-card metadata, not full product-page extraction. Bounded lazy-list scroll scan added in the current candidate; a later 41-item wishlist attempt reported 16 then 32 stuck until manual scroll showed 41, so an early-stop fix was applied (10 unit/JSDOM synthetic tests only); the owner re-tested and reported the fixed scan works on the 41-item wishlist (2027-01-01), noting repetitive end-of-list probing, so a smoother single end probe was added; after reloading, the owner reported on 2027-01-01 that it is much better live (scroll-restore/import confirmation and wider MV-04 matrix remain open) | No credentials, cookies, private page HTML or personal product data collected/committed; read-only user-initiated import/scroll scan | Project owner |

This is partial live evidence only; it confirms the observed AliExpress wishlist fallback path in that environment. Full product-page extraction for those blocked pages, optional AliExpress thumbnails/full-details flow, cart, other AliExpress regional/account variants, Amazon and eBay rows remain unverified. **MV-04 stays open.**

**Lazy-loaded wishlist follow-up (2026-12-31 reports; live confirmations 2027-01-01; smoothness refinement confirmed better live):** the owner first reported that the real AliExpress wishlist populates additional product cards as the page scrolls, so single-pass DOM discovery could miss items. A bounded, user-initiated read-only scroll scan was added for AliExpress lists (popup re-discovers and merges cards while scrolling, stops at end or hard limits, reports when limited, and restores the original scroll position; no clicks/navigation/account changes/observer). In a live retest on a 41-item real wishlist, the owner then reported the first popup attempt found 16 products, a second attempt showed scanning and found 32, repeated attempts stayed at 32, and after manually scrolling the page down and reopening the popup it found all 41. The scan was stopping early after 4 no-new-item scroll steps; this was fixed so viewport movement through already-loaded cards counts as progress, caps are 90 steps / 45 s (500 items / 4 stalled steps). After reloading, the owner re-tested and reported on 2027-01-01 that the fixed scan now works on the 41-item wishlist, but noted the end-of-list probing appeared to try a couple of times to load more. A smoothness refinement now waits/probes only when a step reaches the actual end of the currently rendered list (wait up to 3.5 s, at most one small bounded nudge) and uses short ~120 ms settle waits for intermediate steps. Coverage is unit/JSDOM synthetic only (10 tests in `tests/lazy-scan.test.ts`). After reloading the refined build, the owner reported on 2027-01-01 that it is much better live. To close this item, reload `dist/brave-mv3` in the disposable/real profile, open the same 41-item wishlist (without manually scrolling first), open the Custodarium popup, and confirm: (1) the popup scan reports all 41 products without needing a manual scroll first with a single subtle end-of-list probe, (2) the tab returns to its previous scroll position after the scan, (3) the import preview lists the remaining wishlist products and import completes without account/cart mutation. Record only counts/results (no private page content or personal product data) and keep MV-04 open until filled.

**Related decision:** browser bookmark import remains deferred (no `bookmarks` permission requested); record that it is not part of beta and no bookmark permission/access is claimed.

## MV-05 — Store-policy, consent-flow and public-page validation

**Covers:** store-policy/consent-flow and public privacy URL gate (issue #10). Requires store-policy legal review and account owner participation; not satisfied by code tests alone.

1. Confirm `PRIVACY.md` is publicly reachable at <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md> from a logged-out/private browser and matches the store privacy/data-use questionnaire (`docs/release/STORE_SUBMISSION.md`).
2. Review Brave/Chrome/Firefox extension policies against the final manifest: install shows no host permissions; capture on activeTab works; optional media origin prompt appears only on save/explicit action with clear reason; denying/cancelling prompt leaves no partial product; optional AliExpress permission is narrow and explicit; no telemetry/ads/remote code claims match the package verifier output.
3. Verify `unlimitedStorage` justification, single purpose, remote-code declaration, data-collection disclosures, screenshot/promo assets (synthetic only, see `docs/release/ASSET_LICENSING.md`), support/security contact and privacy URL in each store draft.
4. Fresh-install update/smoke on Brave/Chrome/Firefox where available: install, capture synthetic product, reload extension/service worker, confirm data persists, inspect extension network requests during idle and capture to confirm no unexpected developer endpoints; record any anomalies.
5. Record store account submission/review outcomes separately; do not include credentials in repo files.

**Result template:** `Date | Store/channel | Policy version | Checklist PASS/FAIL + notes | Account/owner`.

## MV-06 — Optional destructive storage-eviction / real disk-full observation

**Covers:** issue #3/#5 residual risk. **Do not run on a personal profile or primary disk.** This is optional if beta ships with explicit non-persisted/local-only/backup caveats and the owner accepts the risk.

Use a disposable VM/test disk/profile with a hard quota/disk limit, seed a synthetic library (e.g. `scripts/hardening/headed-storage-brave.mjs` pattern), then fill until the browser reports quota pressure/disk full or force-evict via browser test policy if available. Observe whether the extension surfaces failures without corrupting existing rows/archives, whether UI remains usable, whether retrying after freeing space recovers, and whether export/backup warnings appear. Record exactly what happened; forced eviction/disk-full may legitimately be recorded as "accepted risk, not tested".

## Final sign-off table

| Gate | Tested by | Date | Environment | Result/evidence link | Remaining action |
|---|---|---|---|---|---|
| MV-01 Accessibility/AT/zoom | Project owner (self-reported) | 2026-12-29 | Windows 11 Pro `10.0.26200`, Brave `159.1.101.63`, Windows Narrator `10.0.26100.8972`, synthetic local fixtures | **PASS** for scoped human session (see MV-01 section above; automated pre-check 173 checks/0 issues in `docs/testing/HARDENING_RESULTS.md`) | None for scoped walkthrough; native Brave permission bubble was not auto-announced on first attempt (browser UI; reachable by Tab, later announced). Other OS/browsers/screen readers not covered |
| MV-02 Real-photo library | | | | | |
| MV-03 Cross-OS/Firefox/Chrome/real archives | | | | | |
| MV-04 Live retailers | Project owner (self-reported) | 2026-12-31 | Windows 11 Pro, Brave 159, real signed-in AliExpress wishlist (17 items) | **PARTIAL only:** 12 imported on first attempt; 5 extraction failures fixed via list-card metadata fallback and all 5 then imported (`5 succeeded, 0 skipped, 0 failed`); bounded lazy-list scroll scan added for items the wishlist appends on scroll (unit/JSDOM synthetic coverage only); a 41-item live follow-up reported early stopping at 16/32 vs 41 after manual scroll, an early-stop fix was applied and the owner reported on 2027-01-01 that the fixed scan works live on the 41-item wishlist; a smoother single end-of-list probe was then added and the owner reported on 2027-01-01 that it is much better live; see MV-04 section above. Not full MV-04 completion | Live confirmation on the 41-item wishlist that the smoothness refinement discovers all 41 with a single subtle end probe, scroll is restored and import completes without account/cart mutation; Amazon/eBay rows, AliExpress cart/product-page/optional full-details/regional variants, and full product extraction for blocked pages remain unverified; gate stays open |
| MV-05 Store policy/consent/privacy URL | | | | | |
| MV-06 Eviction/disk-full (optional) | | | | | Automated isolated extension-target heap/extension-renderer measurement passed 2026-12-29 in Brave 159 + Playwright Chromium 147 on empty/2-product states (see `docs/testing/HARDENING_RESULTS.md`); forced eviction/disk-full remains optional/unrun |

Update `docs/release/RELEASE_CHECKLIST.md` and GitHub issues #3/#4/#5/#8/#10 only with the actual recorded outcomes; leave items unchecked while unrun.
