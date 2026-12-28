# Security Policy

Custodarium is in pre-release development with **no stable public release or store publication yet** (a `v1.0.0-beta.1` candidate is prepared but not published/tagged). Avoid publishing exploitable vulnerabilities or real private shopping data in public issues.

## Report a vulnerability privately

Private vulnerability reporting is enabled for this repository. Use the **Security** tab of the GitHub repository and choose **Report a vulnerability** (direct link: <https://github.com/attaloslife/custodarium/security/advisories/new>) to open a confidential GitHub Security Advisory visible only to maintainers and the reporter.

- Include the affected version/commit, browser and OS, minimal reproduction steps, and the impact you observed. Synthetic fixtures or redacted minimal HTML are preferred.
- **Do not send** passwords, raw cookies/session tokens, payment details, delivery addresses or private `.custodarium` archives. No reporter should need to sign in to a retailer or share an account to demonstrate an issue.
- Maintainers will acknowledge reports on a best-effort basis (this is a pre-release volunteer project), coordinate a fix and disclosure timeline with the reporter, and credit reporters unless anonymity is requested. Please allow time for a fix before public disclosure.

There is **no bug bounty program** and no independent security audit has been performed. Internal pre-release hardening evidence through v0.9.5 and `v1.0.0-beta.1` package/source verification is recorded in [docs/security/SECURITY_REVIEW.md](docs/security/SECURITY_REVIEW.md) and [docs/testing/HARDENING_RESULTS.md](docs/testing/HARDENING_RESULTS.md); remaining release/store-policy gates are listed in [docs/release/RELEASE_CHECKLIST.md](docs/release/RELEASE_CHECKLIST.md).

## Supported versions

| Version | Support status |
|---|---|
| Unreleased `main` / pre-release milestones (through v0.9.5) | Development builds only; no security support commitment |
| `v1.0.0-beta.1` (candidate prepared, not yet published/tagged) | Prepared release candidate; no security support commitment until actually published |
| `v1.0.0-beta.*` (when published) | Latest beta only, best-effort pre-release fixes |
| `v1.0.0` and later stable releases | Latest stable release and the immediately preceding stable minor receive security fixes; older releases are unsupported |

Until a public release exists, verify and report against the latest commit on `main` with the browser/OS versions used. Prepared beta artifacts/checksums and remaining gates are recorded in [docs/release/RELEASE_NOTES_v1.0.0-beta.1.md](docs/release/RELEASE_NOTES_v1.0.0-beta.1.md) and [docs/release/RELEASE_CHECKLIST.md](docs/release/RELEASE_CHECKLIST.md).

See the [threat model](docs/security/THREAT_MODEL.md), [permissions register](docs/security/PERMISSIONS.md) and [privacy summary](PRIVACY.md).
