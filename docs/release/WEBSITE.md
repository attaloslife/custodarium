# Custodarium public website

**Status:** static site prepared in `site/` with a GitHub Pages deployment workflow. **Not yet deployed** until GitHub Pages is enabled for the repository and the workflow completes; store submission remains a separate, unstarted MV-05 gate.

## Pages and URLs

- Landing page: `site/index.html` → <https://attaloslife.github.io/custodarium/> (planned/current GitHub Pages URL)
- Privacy policy: `site/privacy/index.html` → <https://attaloslife.github.io/custodarium/privacy/>
- Canonical privacy source: [`PRIVACY.md`](../../PRIVACY.md) at <https://github.com/attaloslife/custodarium/blob/main/PRIVACY.md>

The GitHub Pages site is a project site served under `/custodarium/`; all asset links are relative so the pages work both at that path and if a custom domain is added later. The privacy page mirrors `PRIVACY.md` and links back to the canonical Markdown source.

## What the site is

- Static HTML and CSS only (`site/`): **no JavaScript, no analytics, no trackers, no remote fonts, styles or images, no third-party scripts**.
- Landing page sections: hero with the `v1.0.0-beta.1` Windows 11 + Brave pre-release status (explicitly not yet published in the Brave Store), feature overview, synthetic screenshot showcase, privacy-by-design summary, beta scope/limitations and footer links to the repository documentation.
- Privacy policy page: rendered copy of `PRIVACY.md` (effective date `2026-12-28`) with the same disclosures: local-only storage, self-hosted/system fonts only, minimal permissions (`activeTab`, `scripting`, `unlimitedStorage`, optional host access not granted at install), no telemetry/backend/remote code/affiliate rewriting, read-only retailer access, unencrypted archive warning and deletion/retention notes.
- Assets are copied locally under `site/assets/` from project-owned sources only:
  - branding: `assets/branding/logo-horizontal-{light,dark}.svg` copies;
  - icons: `public/icon/{32,48}.png` copies;
  - screenshots: the five synthetic 1280x800 PNGs from `docs/release/store-assets/` (see `docs/release/ASSET_LICENSING.md`).

## Deployment

GitHub Actions workflow `.github/workflows/pages.yml` uploads `site/` and deploys it to GitHub Pages on pushes to `main` that touch `site/**` or the workflow (plus `workflow_dispatch`).

**One-time repository setting:** because GitHub Pages is not yet enabled for this repository, an owner/administrator must open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions** (or provide a token with Pages administration permission and run the workflow with Pages enabled). After that, re-run the **Deploy website** workflow or push a site change. `GITHUB_TOKEN` alone cannot enable Pages automatically, so the workflow does not attempt to enable it.

## Verification

Run locally:

```powershell
node scripts/release/check-site.mjs
```

The check (also added to CI) verifies:

- required pages, metadata, skip link/main content, no `<script>` tags, no remote subresources/iframes/objects and safe external links;
- all local links/assets resolve and CSS avoids remote `@import`/URLs;
- every image has alt text and dimensions;
- the five screenshots match the store-asset source files byte-for-byte at 1280x800, and logo/icon copies match their sources;
- required privacy disclosures and all `PRIVACY.md` section headings are present in the rendered privacy page;
- no store-listing badge/link is published while the beta is not submitted, and the page states the beta is not yet published.

Headless Brave layout review on 2027-01-02 (local static server, disposable profile, no extension loaded): desktop 1440x900, tablet 768x1000 and mobile 390x844 for the landing page, plus 1440x900 and 390x844 for the privacy page — no horizontal overflow, local assets loaded (below-fold screenshots load lazily), zero external network requests. The screenshots were reviewed for typography, spacing, mobile navigation, privacy copy, beta status and footer links.

## Open gates

- Enable GitHub Pages in the repository settings, deploy the site and verify both public URLs logged-out (HTTP 200) and content freshness.
- Record the website privacy URL in `PRIVACY.md`, `STORE_SUBMISSION.md`, MV-05 checks and the store listing after it is verified publicly reachable; keep the GitHub Markdown source linked as canonical.
- Final owner/legal review of the website copy, privacy wording, branding/trademark sign-off and the separate MV-05 store-policy/consent/store-submission gates remain open. This site does **not** mark MV-05 complete and does not submit or publish the beta.
