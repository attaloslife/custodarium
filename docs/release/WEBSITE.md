# Custodarium public website

**Status:** static site in `site/` deployed to GitHub Pages on 2027-01-02 through `.github/workflows/pages.yml` (workflow source enabled for the repository). Public pages verified logged-out HTTP 200 with content matching the repository `site/` files. Store submission remains a separate, unstarted MV-05 gate; MV-05 owner/legal review remains open.

## Pages and URLs

- Landing page: `site/index.html` → <https://attaloslife.github.io/custodarium/> (live, logged-out HTTP 200 verified 2027-01-02)
- Privacy policy: `site/privacy/index.html` → <https://attaloslife.github.io/custodarium/privacy/> (live, logged-out HTTP 200 verified 2027-01-02)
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

**Repository setting:** GitHub Pages is enabled with build type **workflow** (GitHub Actions) as of 2027-01-02; the initial post-enable `workflow_dispatch` run succeeded. If Pages is ever disabled/recreated, an owner/administrator must set **Settings → Pages → Build and deployment → Source** to **GitHub Actions** (the repository `GITHUB_TOKEN` alone cannot enable Pages, so the workflow does not attempt to enable it) and re-run the **Deploy website** workflow or push a site change.

## Verification

Run locally:

```powershell
node scripts/release/check-site.mjs
```

The check (also added to CI and available as `npm run site:check`) verifies:

- required pages, metadata, skip link/main content, no `<script>` tags, no remote subresources/iframes/objects and safe external links;
- all local links/assets resolve and CSS avoids remote `@import`/URLs;
- every image has alt text and dimensions;
- the five screenshots match the store-asset source files byte-for-byte at 1280x800, and logo/icon copies match their sources;
- required privacy disclosures and all `PRIVACY.md` section headings are present in the rendered privacy page, and the public URL is consistent between `PRIVACY.md` and the rendered page;
- no store-listing badge/link is published while the beta is not submitted, and the page states the beta is not yet published.

**Measured results (2027-01-02):** `node scripts/release/check-site.mjs` passed **34/34 checks**. Headless Brave layout review (local static server, disposable profile, no extension loaded): desktop 1440x900, tablet 768x1000 and mobile 390x844 for the landing page, plus 1440x900 and 390x844 for the privacy page — no horizontal overflow, local assets loaded (below-fold screenshots load lazily), zero external network requests. Deployed GitHub Pages URLs verified logged-out HTTP 200 (`/`, `/privacy/`, `/styles.css`, screenshot and logo assets) with normalized deployed HTML matching the repository `site/` files. The CI workflow runs `check-site.mjs` on pushes/PRs, and the successful CI run for the website commit passed it.

## Follow-up / open gates

- Public website/privacy URL recorded in `PRIVACY.md`, `STORE_SUBMISSION.md`, `RELEASE_CHECKLIST.md`, `MANUAL_VERIFICATION.md`, `SECURITY_REVIEW.md` and `HARDENING_RESULTS.md`; keep canonical GitHub Markdown source linked.
- Final owner/legal review of the website copy, privacy wording/URL, branding/trademark sign-off and the separate MV-05 store-policy/consent/store-submission gates remain open. This site does **not** mark MV-05 complete and does not submit or publish the beta.
