# Technical Architecture — approved baseline
**Stack:** TypeScript; WXT/Vite; Preact/native CSS; IndexedDB/Dexie; fflate subject to ZIP64 feasibility; Web Crypto SHA-256; native image APIs; Vitest, Playwright; GitHub Actions; Apache-2.0. No backend, cloud auth, external AI or telemetry.

**Extension entrypoints:** minimal toolbar popup, full-tab dashboard, event-driven MV3 background and narrowly authorised on-demand capture scripts.
**Modules:** `core/`, `database/`, `retailers/{shared,amazon,aliexpress,ebay,universal}/`, `capture/`, `media/`, `archive/`, `search/`, `components/`, `locales/`, `styles/`, `types/`, `utils/`; tests and fixtures.
**Pipeline:** authorised page → adapter detection → extract selected variation and structured fields → normalise+validate with provenance → show capture preview/consent → duplicate detection → local IndexedDB transaction → local binary+thumbnail generation. Missing fields remain absent.
**Lifecycle:** no background keepalive/polling; load adapters lazily; virtualise dashboard; bound import fetches to three; persist queue for manual resume; no unattended retailer access.
**Asset management:** original bytes separate from metadata, SHA-256 content dedup, safe reference-count cleanup, browser-generated thumbnail cache, selected image cap (one default, three total).
**Feasibility gates:** storage quota/eviction, IndexedDB blob performance, ZIP64 multi-GB streaming with actual browser file APIs, permission/network/CORS behavior, authenticated list handling, worker suspension, Firefox-specific compatibility. Change dependencies only through documented decision.
**Data safety:** user-approved revisit changes, reversible trash and migration strategies, archive integrity, strict isolation and sanitisation.
