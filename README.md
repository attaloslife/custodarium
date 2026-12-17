# Custodarium
**Preserve what you discover.**

Custodarium by Attalos is a planned open-source, lightweight, local-first universal product library browser extension. It preserves product specifications, original images and documents offline, independently of shop listings.

> **Status: approved specification / foundation only.** No functional extension has been implemented or released.

## Core requirements
- Brave first, Chrome next, Firefox after.
- Universal and manual product capture, with dedicated Amazon, AliExpress and eBay adapters planned.
- Save the **selected variation only**, one downloaded original-quality primary image by default, optionally **two more** (three maximum), plus separate datasheets and documents.
- Read-only bulk import of accessible wishlists, carts, saved-for-later, watchlists, bookmarks and product URL lists; resumable, bounded queue with preview/report.
- Nested folders with multi-folder membership, tags, favourites, rich-text notes, offline search, grid/list/table dashboard.
- Independent retailer product records, optional manual linking, comparison and transparently calculated combined ratings.
- Revisit-triggered change suggestions requiring explicit approval. No background price polling.
- Complete library export/import using publicly specified `.custodarium` ZIP/ZIP64+JSON archives including original assets, without a proprietary service.
- No mandatory account, backend, cloud, analytics, telemetry or ads.

## Documentation
[Master plan](docs/planning/MASTER_DEVELOPMENT_PLAN.md) · [Requirements](docs/planning/FUNCTIONAL_REQUIREMENTS.md) · [Roadmap](docs/planning/ROADMAP.md) · [UX](docs/design/UX_SPECIFICATION.md) · [Architecture](docs/architecture/TECHNICAL_ARCHITECTURE.md) · [Database](docs/architecture/DATABASE_SCHEMA.md) · [Retailer adapters](docs/architecture/RETAILER_ADAPTERS.md) · [Archive](docs/archive-format/SPECIFICATION.md) · [Security](docs/security/THREAT_MODEL.md) · [Agent rules](AGENTS.md).

Proposed stack: TypeScript, WXT, Preact, Vite, IndexedDB/Dexie, fflate (ZIP64 feasibility pending), Web Crypto SHA-256, Vitest, Playwright and GitHub Actions. Trademark clearance and final licensed brand assets pending. [Apache-2.0](LICENSE).
