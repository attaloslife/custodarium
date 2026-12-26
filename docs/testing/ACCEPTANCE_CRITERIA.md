# Acceptance criteria
**Foundation:** public Apache-2.0 repo, documented approved baseline, installable minimal Brave scaffold, reproducible build with lockfile, CI typecheck/build/tests. Docs alone do not satisfy v0.0.1.
**Feasibility:** local Blob exact-byte persistence; quota/eviction behaviour; ZIP64 multi-GB streaming/interoperability; current authenticated list discovery/permissions; worker pause/resume; measured idle CPU/network.
**Capture:** selected variant identity and price, original local binary, 1 default / max 3 images; docs separate; missing source listing doesn't break offline view; incomplete fields not invented.
**Bulk:** read-only retailer source, selectable preview, pagination when accessible, bounded queue, pause/resume/cancel, dedup/retry/partial report; blocked pages handled without bypass.
**UI/data:** offline search/filter/notes/folders/linked records, robust migrations, asset dedup and reference-safe deletion, accessible/virtualised dashboard.
**Portability:** exact original bytes, all links/tags/notes/metadata, manifest/checksum/schema validation, safe non-destructive import, cross-browser/OS roundtrip tests at scheduled ports.
**Security/privacy:** no telemetry, no credential extraction, no active snapshot/script injection, no automatic account changes/background polling; adversarial ZIP/HTML tests.
**Release:** automated tests plus measured performance, browser-specific manual testing, clear limitations and store-policy compliance.

**v0.9.5 hardening evidence (2026-12-26):** automated adversarial/sanitisation, manifest/CSP/background guards, accessibility-tree audit, full-browser 10k/50k dashboard benchmark and bounded 1,000-entry/65.5 MB incompressible archive export/import benchmark passed; see `docs/testing/HARDENING_RESULTS.md`. Headed quota/eviction/idle RAM, live retailer matrix, manual cross-browser/OS archive round trips and store-policy/release checks remain open prerequisites.
