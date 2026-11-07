---
name: anki-sync-download-bumps-usn
description: Serving /sync/download bumps the server's usn and mod; store the downloaded file's col.mod, take server usn from meta right before a normal sync
type: fact
---
*(as of 2026-11-07)* Anki's `server_download` runs `increment_usn` before sending the file, so after a download the server's meta.usn and meta.mod change (they equal the downloaded file's col.usn/col.mod). Consequences in `server/src/anki/sync.ts`:
- `server_mod` stored = downloaded file's `col.mod`, not the meta read before the download.
- Pending rows must be sent with `usn = meta.usn` from a meta call made right before `start` (no download in between), else other clients would never pull them.
Verified end to end against a local `python -m anki.syncserver` (pushed web reviews, re-downloaded, Python `fix_integrity` OK).
Related: [[anki-sync-protocol]]
