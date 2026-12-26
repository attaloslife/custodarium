# Archive safety

Treat every imported ZIP as hostile.

## Implemented controls (v0.7.0)

- **ZIP structure validation:** custom strict central-directory/local-header scanner before decompression. Rejects non-canonical/absolute/traversal/overlong/control-character paths, duplicate and case/Unicode-confusable names, unexpected paths/directories, symlinks and special file types, encrypted entries (including strong encryption and masked header bits), unsupported flags/methods/versions, multi-disk ZIP/ZIP64, duplicate local headers, overlapping entry ranges, header conflicts, truncated structures and trailing central-directory bytes.
- **Resource bounds:** streaming decode with declared and actual byte enforcement; default limits 100,000 entries, 64 MiB per JSON entry, 1 GiB per asset, 16 GiB total uncompressed bytes and 512-character paths. Declared sizes and actual decompressed output are both checked (including understated ZIP bombs).
- **Content validation:** SHA-256 checksums cover every non-checksum entry; manifest format/version/schema version/encoding/algorithm/counts/settings consistency are validated; JSON records are schema-checked (required fields, types, enums, lengths, timestamps, decimal/currency formats, HTTP(S)-only URLs without credentials); foreign keys, folder cycles, link canonicalisation, unique ids/tags/checksums, asset path/sha/MIME/size/directory alignment and gallery limits are verified.
- **Untrusted HTML/assets:** HTML notes and HTML snapshots are sanitised on export and again on import (new digest/path on import), scripts/event handlers/dangerous elements/unsafe URLs are stripped, active image MIME types are rejected for product images, and attachments are never executed.
- **Transactional staged import:** all archive parsing, checksum verification and asset staging to OPFS (memory fallback) complete before touching the database. Merge, Import into folder and Replace run in Dexie read-write transactions and roll back on failure; Replace requires explicit UI confirmation and offers a full backup export first.
- **Export integrity:** assets are streamed, hashed while writing and checked against their stored SHA-256; partial exports omit broken links. OPFS export files are cleaned up after download and stale export files are removed on the next page session.
- **Honest integrity limits:** archive SHA-256 provides corruption/consistency detection, not authenticity or tamper-proof origin. Archives are unencrypted in v1 and the UI warns users not to share them; no signing, encryption or key management is claimed.

Automated coverage lives in `tests/archive-security.test.ts`, `tests/archive-sanitize.test.ts`, `tests/archive-schema.test.ts`, `tests/archive.test.ts` and `tests/archive-interop.test.ts`.

## v0.9.5 hardening evidence

- Snapshot sanitisation is now covered on both export and import, including re-hashing/aliasing after sanitisation (`tests/archive-sanitize.test.ts`); adversarial note/snapshot sanitizer tests cover encoded links and embedded active vectors.
- Bounded many-entry/incompressible-media benchmark (`scripts/hardening/benchmark-archive.mjs`): 1,000 products + 1,000 random 64 KiB document assets (65.5 MB, 1,014 entries, 65.95 MB archive) exported and imported through the real dashboard Archives UI in headless Brave; peak JS heap 12.5 MB export / 19.2 MB import, Node checksum validation found 0 mismatches, post-import counts 1,000/1,000/1,000. See `docs/testing/HARDENING_RESULTS.md`.
- Remaining archive release gates: headed multi-GB/many-entry benchmark with real browser memory attribution and manual cross-browser/OS `.custodarium` round trips (Windows Brave/Chrome/Firefox as available), tracked in issue #4. Archives remain unencrypted in v1.
