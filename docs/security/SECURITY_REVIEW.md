# Security and privacy hardening review - v0.9.5

**Date:** 2026-12-26
**Status:** internal pre-release review and automated hardening checks completed; **not** an independent third-party security audit. Several headed/manual/store-policy gates remain open (see `docs/testing/HARDENING_RESULTS.md` and `docs/release/RELEASE_CHECKLIST.md`).

## Scope reviewed

- Production manifest and CSP (`wxt.config.ts`), permissions register (`docs/security/PERMISSIONS.md`), event-driven MV3 background entrypoint (`src/entrypoints/background.ts`).
- Capture/import fetch and permission paths (`src/capture/`, `src/bulk/`, retailer extractors).
- Rich-text note, snapshot and archive sanitisation/validation (`src/dashboard/sanitize.ts`, `src/snapshots/`, `src/archive/`).
- Local database/asset lifecycle and revisit transaction path (`src/database/`, `src/revisit/`).
- Export/import UI warnings and unencrypted archive limitations.
- Built extension package composition and dependency tree (`package-lock.json`).

## Verified controls (automated)

- **Permissions/CSP:** production manifest requests only `unlimitedStorage`, `activeTab`, `scripting` and optional `http/https` host permissions; no host permissions at install, no content scripts, no web-accessible resources, no externally connectable messaging, no `declarativeNetRequest`/`webRequest`/cookies/history/tabs/downloads permissions and no `<all_urls>`. Production CSP keeps `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'` and no `unsafe-inline`/`unsafe-eval`/development websocket allowances. Tests live in `tests/foundation.test.ts`.
- **Background/network behavior:** background entrypoint only registers the `runtime.onMessage` quick-save listener; static guards reject timers, alarms, keepalive, webRequest, tab polling, `eval`, `new Function`, `importScripts` and known analytics endpoints in core modules (`tests/security-hardening.test.ts`). No telemetry or remote code is bundled.
- **Sanitisation:** notes and snapshots allow only inert structural markup and safe links; adversarial tests cover encoded/obfuscated `javascript:`/`data:`/protocol-relative URLs, event/style/id/class/data attributes, scripts/styles/templates/math/SVG/iframes/objects/embeds/forms/inputs/buttons/media/images, `srcdoc`, `formaction`, `base`/`meta`/`link`, and idempotence (`tests/notes-sanitize.test.ts`, `tests/snapshot-sanitize.test.ts`). Snapshots are re-sanitised on capture, display, export and import with a 250,000-character bound.
- **Archive safety:** hostile ZIP/ZIP64, path traversal/confusables, symlinks, encryption/flags/methods, overlapping entries, ZIP bombs, checksum/schema/foreign-key/folder-cycle/gallery validation, staged transactional rollback, HTML note/snapshot re-sanitisation, snapshot-export sanitisation/re-hash/alias and cross-tool extraction/repacking tests remain in `tests/archive*.test.ts` (all passing).
- **Revisit updates:** transactionally apply only allowlisted metadata/spec changes; tampered patches containing status/favourite/archived are ignored; notes/folders/tags/links and existing assets are preserved; missing fields never clear known data (`tests/revisit.test.ts`).
- **Built package:** `dist/custodarium-0.9.5-brave.zip` contains only popup, dashboard, capture, import and background bundles/static assets; the development feasibility lab is excluded from production builds. No remote scripts/fonts/images are fetched by extension pages; media fetches remain user-authorised/credentials-omitted from capture/import flows.

## Dependency audit

- `npm audit --omit=dev --json` (2026-12-26): **0 vulnerabilities** in production/runtime dependencies (`dexie 4.4.7`, `fflate 0.8.4`, `preact 11.3.0`).
- Full `npm audit --json` (2026-12-26): **9 advisories in dev/build tooling only** (4 moderate, 5 high): `@preact/preset-vite`/`vite-prerender-plugin`/`node-html-parser`/`css-select`/`css-what`/`domutils`/`htmlparser2`/`linkedom`/`wxt`. Some have no upstream fix; these packages build extension bundles and are not shipped as runtime code. No lockfile change or runtime dependency was introduced in v0.9.5; track upstream updates before release and re-run `npm audit --omit=dev` in CI/release checks.
- Locked dependencies via `package-lock.json`; no package manager scripts were added at runtime.

## Accessibility focus (automated)

- `scripts/hardening/a11y-brave.mjs` audited 11 production page states via CDP accessibility tree: 330 interactive controls, no unnamed interactive controls/dialogs/images, no duplicate IDs, no unlabeled form controls, `lang="en"` present.
- Existing browser e2e verifies dialog focus trapping, autofocus, Escape close and focus restore; CSS includes visible focus outlines and `prefers-reduced-motion`.
- Manual screen-reader, zoom/reflow, contrast and keyboard-only walkthrough remains a release task.

## Known limitations / residual risk

- Archives are **unencrypted** in v1; SHA-256 proves consistency, not authenticity. Users are warned in the Archives dialog and docs.
- Local storage is bounded by browser quota/eviction; headed Brave quota uplift with `unlimitedStorage`, eviction behavior and idle-RAM attribution are not yet verified (issues #3/#5).
- Live signed-in/regional retailer verification, CAPTCHA/rate-limit/fallback behavior across Amazon/AliExpress/eBay remains pending (issue #8); no bypass or account mutation is implemented.
- Headed multi-GB and cross-browser/OS archive round trips remain pending (issue #4); bounded 1,000-entry/65.5 MB incompressible export/import benchmark passed headless.
- Store-policy/consent-flow validation for Brave/Chrome/Firefox, a tested confidential vulnerability-reporting channel and independent security audit remain before stable release (issue #10; `SECURITY.md`).
- Dev-toolchain npm advisories listed above remain until upstream fixes or toolchain updates are adopted.
