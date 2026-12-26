# Privacy and Security — approved threat model
**Trust boundaries:** retailer pages, third-party links/assets and imported .custodarium files are untrusted; extension privileged contexts must validate messages, origins and data. Local browser-profile isolation is **not encryption**.

**Privacy:** no backend, telemetry, account, targeted analytics/ads, affiliate rewriting, network calls to Attalos, general browsing history, passwords, cookies, payment info, shipping addresses, order history or device fingerprinting. Site reads only after user permission/interaction; no unattended shopping activity.

**Permission direction:** activeTab, scripting, storage, contextMenus, downloads; unlimitedStorage only if justified; optional bookmarks/notifications and narrowly scoped on-demand host permissions. Avoid history, cookies, webRequest interception, universal host access, location, microphone/camera/clipboard reading. Browser-specific manifest review required.

**Defences:** strict CSP and safe output encoding; sanitise rich text and static snapshots; remove scripts, iframes, live forms, network loads/tracking pixels; safe attachment types/preview, never auto-execute SVG, PDF, CAD or Office files; privilege-bound internal messages. Reject unsafe archive paths, duplicate names, excessive expansion, corrupted checksums and invalid JSON; staged rollback; safe asset reference counting and deletion; lock dependencies, audit and scan. No remote executable code or bypass of retailer access controls.

**Risk disclosure:** user archive export is unencrypted and may expose sensitive shopping interests; deletion of browser profile/extension may destroy local data; operating-system compromise is not eliminated by extension storage isolation; no built-in antivirus. SHA-256 is integrity, not proof of authenticity.

**Documentation/release obligations:** privacy policy, security reporting, dependency licence notices, store disclosures, threat-model review, release checksums and feasible SBOM.

**v0.9.5 review status:** automated adversarial HTML/archive/file tests, manifest/CSP/background static guards, production-dependency audit (`npm audit --omit=dev`: 0 vulnerabilities), accessibility-tree audit and bounded browser performance/archive benchmarks are recorded in `docs/security/SECURITY_REVIEW.md` and `docs/testing/HARDENING_RESULTS.md`. Independent security audit, dev-toolchain advisory disposition, headed quota/idle-RAM checks, live retailer verification, store-policy validation and confidential vulnerability-reporting channel remain open before stable release (`docs/release/RELEASE_CHECKLIST.md`).
