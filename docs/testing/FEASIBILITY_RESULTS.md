# Feasibility results — v0.0.2 prototypes

**Date:** 2026-12-19
**Status:** prototype measurements recorded; not a release and not a claim that all feasibility gates are closed.

## Environment and method

- Windows (`win32`), Node.js `v26.15.1`
- Brave Browser `159.1.101.63` (Chromium 159), headless (`--headless=new`) with fresh temporary profiles
- Extension loaded unpacked from `dist/brave-mv3` (production build)
- Internal unlisted extension page `feasibility.html` (development/non-production builds only; **excluded from production builds** since the v0.5.0 pre-work polish), invoked by scripts in `scripts/feasibility/`
- External ZIP implementation: PowerShell/.NET `System.IO.Compression.ZipArchive`; listing also checked with `bsdtar 3.8.9`
- No browser permissions were added to the production manifest during these tests

Reproduce (Windows, Brave and PowerShell installed):

```bash
npm ci
# The feasibility lab is stripped from production builds; build a development-mode artifact for it:
npx wxt build -b brave --mode development
export CUSTODARIUM_EXTENSION_DIR=dist/brave-mv3-dev   # PowerShell: $env:CUSTODARIUM_EXTENSION_DIR = 'dist/brave-mv3-dev'
node scripts/feasibility/run-storage-zip64.mjs
node scripts/feasibility/run-large-archive.mjs
node scripts/feasibility/run-permissions.mjs
node scripts/feasibility/run-idle-worker.mjs
```

Production builds (`npm run build`, `npm run build:brave`, `npm run zip:brave`) contain only popup, dashboard, capture and background entrypoints.

Each runner accepts an optional output directory; otherwise it writes JSON under the system temp directory. The large-archive runner temporarily uses about 4.3 GB of disk for the archive and download and removes the archive afterwards.

## 1. IndexedDB Blob persistence and quota

Measured in the extension origin:

| Test | Result |
|---|---|
| 1 MiB random Blob round-trip | SHA-256 and byte length exact match; write 24 ms, read 2.3 ms |
| 10 MiB random Blob round-trip | SHA-256 and byte length exact match; write 22.3 ms, read 8.8 ms |
| 50 MiB random Blob round-trip | SHA-256 and byte length exact match; write 67.5 ms, read 32.9 ms |
| MIME type preservation | `application/octet-stream` preserved |
| Cross-restart durability (8 MiB random Blob) | Stored, browser closed, reopened same profile; SHA-256 and byte length exact match; write 20.1 ms, read 54 ms |

Quota and persistence observations:

- `navigator.storage.estimate().quota` reported **2,147,483,648 bytes (2 GiB)** before and after the tests in a fresh profile.
- `navigator.storage.persisted()` was `false`; `navigator.storage.persist()` returned `false` in the headless extension page.

**Interpretation / open items:**

- Exact-byte local Blob persistence and reload durability pass on Brave.
- A 2 GiB default quota is likely insufficient for large image libraries; `unlimitedStorage` was approved and added for v0.1.0 (see decision log). Follow-up check after adding it: `navigator.storage.estimate().quota` still returned 2,147,483,648 bytes in the fresh headless Brave setup, so at the v0.0.2 stage the actual quota uplift was **not yet confirmed**. **Headed update (2026-12-27):** `scripts/hardening/headed-storage-brave.mjs` wrote 40 x 64 MiB = 2,684,354,560 bytes (~2.5 GiB) with 0 errors while `estimate().quota` still reported 2 GiB, verified exact readback/restart durability and delete+restart reclamation; `persisted()` remained false and forced eviction was not tested (destructive); the owner recorded MV-06 forced eviction/real disk-full as **accepted risk, not tested** on 2027-01-02, with the configurable application storage budget as a separate user guardrail. See `docs/testing/HARDENING_RESULTS.md`.

## 2. ZIP64 streaming and interoperability (fflate 0.8.4)

| Test | Result |
|---|---|
| Browser writes a compressed entry of 4,296,015,872 bytes (4 GiB + 1 MiB) to OPFS via streaming `Zip`/`ZipDeflate` | Archive 4,253,502 bytes in 63.8 s; finished without errors |
| fflate streaming read of its own archive | Entry decompressed 4,296,015,872 bytes, all zero, in 21.8 s |
| .NET `ZipArchive` deep read of browser archive | Entry found, length 4,296,015,872 bytes; all bytes read and zero; no error |
| .NET creates external ZIP64 archive with 4,296,015,872-byte entry | Archive 4,175,693 bytes in 29.0 s |
| fflate streaming read of external .NET archive | Entry decompressed 4,296,015,872 bytes, all zero, in 21.9 s |
| Browser writes a **stored** archive larger than 4 GiB (4,296,016,355 bytes) to OPFS, then downloads it | Written in 33.7 s; downloaded size exact; .NET deep read all 4,296,015,872 entry bytes, all zero; `bsdtar` listed `manifest.json` and `assets/large.bin` |

**Interpretation / open items:**

- fflate 0.8.4 handled ZIP64 size and offset fields above 4 GiB, streaming output to disk without holding a multi-gigabyte array in memory, and remained interoperable with .NET and bsdtar in these tests.
- In the streaming fflate read of the .NET-created archive, `file.originalSize` was `null`; verification must use actual decompressed byte counts and checksums rather than trusting header fields (consistent with the archive security specification).
- Only highly compressible zero payloads were used for the >4 GiB tests. Many-entry archives, incompressible media throughput, decompression-bomb limits and CRC/checksum verification tests were added in the archive milestone (v0.7/v0.9); later headed 4.06 GiB / 520 x 8 MiB incompressible round trips in Brave 159 and Playwright Chromium 147 passed on 2026-12-27 (`docs/testing/HARDENING_RESULTS.md`).

## 3. Permissions, CORS and scripting mechanics

Local `http://127.0.0.1` fixture server, no real retailer pages or credentials:

| Extension context | Request | Result |
|---|---|---|
| Foundation extension (no permissions, CSP `connect-src 'self'`) | Fetch without CORS headers | Blocked (`TypeError: Failed to fetch`) |
| Foundation extension | Fetch with `Access-Control-Allow-Origin: *` | Blocked (`TypeError: Failed to fetch`) by the strict CSP |
| Probe extension with no host permission (default CSP) | Fetch without CORS headers | Blocked by CORS (`TypeError: Failed to fetch`) |
| Probe extension with no host permission | Fetch with CORS allowed | Success, HTTP 200 |
| Probe extension with `host_permissions: ["http://127.0.0.1/*"]` and `permissions: ["scripting"]` | Fetch without CORS headers | Success, HTTP 200 |
| Probe extension with host permission + scripting | `scripting.executeScript` on matching fixture tab | Success, read fixture title and DOM text |

**Interpretation / open items:**

- Host permissions bypass CORS for declared origins, and scripting injection works on permitted origins; without host permissions standard CORS applies.
- The foundation CSP intentionally blocks all external fetches; the future capture/asset download path will require a documented CSP and narrow/optional host-permission decision (never `<all_urls>` by default).
- Live authenticated list discovery/permissions for Amazon, AliExpress and eBay were **not** tested. That requires user-driven checks in a normal signed-in session; no passwords, cookies or private pages were collected. `activeTab` and optional-permission consent flows also remain untested.

## 4. MV3 service worker suspension and idle resources

- Initial background service worker target was observed and then suspended about 31.7 s after browser launch.
- Sending a runtime message from the extension page woke the service worker; with no registered listener, the sender received `Could not establish connection. Receiving end does not exist.` as expected.
- The woken worker was destroyed after **30,040 ms** idle; no keepalive was used.
- After navigating the lab page to `about:blank` and waiting for suspension, no extension targets remained active.
- 10-second process-tree sample (7 Brave processes in both runs):

| Measurement | Extension profile | No-extension baseline |
|---|---:|---:|
| CPU over 10 s | 0.0625 s (0.625% of one core) | 0.1094 s (1.094% of one core) |
| Working set | 339.6 MB | 308.0 MB |
| Established remote HTTPS endpoints | 3 distinct Brave/OS endpoints | Same 3 endpoints |

- CPU difference was within noise (extension sample slightly lower). Whole-tree working-set difference was +31.6 MB in headless mode; this is not precise extension-attributable memory measurement and did **not** verify the preliminary `<15 MB` incremental idle RAM target at the v0.0.2 stage.
- **Headed update (2026-12-27):** `scripts/hardening/headed-idle-brave.mjs` repeated the measurement in fresh headed Brave profiles with the production extension loaded but no extension page opened: worker suspended in 5/5 trials (~30.4-30.7 s), identical 8-process profile to the no-extension baseline, no new remote service ranges, 10-second whole-tree samples over 5 paired trials measured median deltas of **+6.5 MB working set / +2.6 MB private memory** and paired CPU **+0.375% of one core** (range -0.313-1.093). This is a whole-tree bound; isolated extension-target heap/extension-process measurement was added 2026-12-29 (max 4.34 MB target heap, 101.28 MB extension-process working set in Brave 159 on empty/2-product states); see `docs/testing/HARDENING_RESULTS.md`.
- **Headed storage update (2026-12-27):** `scripts/hardening/headed-storage-brave.mjs` wrote 2,684,354,560 bytes (~2.5 GiB) in a headed Brave profile despite `estimate().quota` still reporting 2 GiB, verified exact readback, restart durability and full delete+restart reclamation; `persisted()` stayed false and forced eviction was not tested (destructive). On 2027-01-02 the owner recorded MV-06 forced eviction/real disk-full as **accepted risk, not tested** (configurable application storage budget added as a separate user guardrail). See `docs/testing/HARDENING_RESULTS.md`.
- Extension code makes no network requests, and CSP restricts extension pages to `connect-src 'self'`; the shared remote endpoints appeared in the baseline without the extension.

## Not covered in v0.0.2 (and later status)

- Forced eviction/destructive quota stress (not performed; MV-06 recorded as **accepted risk, not tested** by the owner on 2027-01-02, with the configurable application storage budget as a separate user guardrail) and large real-library memory; headed quota/durability/reclamation and headed whole-tree idle measurements were added 2026-12-27, and isolated extension-target heap/extension-process measurement in empty/2-product states was added 2026-12-29 (see `docs/testing/HARDENING_RESULTS.md`).
- Firefox runtime compatibility (v1.2). The Chrome-channel MV3 build (`dist/chrome-mv3`) was benchmarked in headless/headed Playwright Chromium 147 on 2026-12-27 (`docs/testing/HARDENING_RESULTS.md`); branded Google Chrome `159.0.8154.113` ignores `--load-extension`, so automated runtime Chrome validation remains pending and the packaged chrome zip was verified separately with `scripts/release/verify-package.mjs`.
- Live authenticated retailer collection discovery/permission prompts (tracked in #8).
- Adversarial ZIP/HTML security tests (added v0.7/v0.9; see `docs/testing/HARDENING_RESULTS.md` and `docs/testing/ARCHIVE_RESULTS.md`).
