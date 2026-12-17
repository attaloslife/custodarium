# Custodarium — instructions for coding agents
Read the approved requirements and architecture in `docs/` before changes. This is a specification-stage repository; never describe planned features as implemented.

## Mandatory constraints
- Local-first, offline, minimal permissions, no mandatory backend/account/telemetry/tracking/ads/affiliate rewriting.
- Brave first, then Chrome and Firefox. WXT/TypeScript/Preact, native CSS, Dexie/IndexedDB preferred until feasibility changes are recorded.
- Event-driven MV3; no idle background polling, always-on observers, blanket cross-site injection or remote executable code.
- Save **one original-quality image by default** and at most **two optional extra**; original files locally, documents separately. No videos.
- Save only the selected variation. Cross-store records remain independent unless the user links them.
- No unattended overwrite; approved revisit-only changes. Missing data must never overwrite known data; user notes/folders/tags and original assets protected.
- Retailer interaction is read-only. Never collect passwords/cookies, bypass CAPTCHA/auth, mutate carts or buy products.
- Treat page HTML, notes, attachments and imported archives as untrusted. Strict CSP, sanitisation, validation, bounded resources, safe ZIP parsing.
- No proprietary lock-in: round-trip full archive with original binary bytes and relationships; separate archive/database/app versions.
- No custom fields/automatic version history/price polling in v1.
## Workflow
Use small issues and tests; report what actually ran, failures, permissions/storage/migration changes and benchmark results. Do not commit credentials, private retailer pages, unlicensed logos/fonts or user library archives. Record any specification change in `docs/decisions/DECISION_LOG.md`.
