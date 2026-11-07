---
name: export-skips-trash
description: Trash (subjects, folders, everything inside a trashed folder) must never leave the account: backup, single-subject export, agent export, stats, share links
type: decision
---
*(as of 2026-11-07)* Rule: nothing in the trash is exported or shared. Trash is inherited from the folders above (`libraryStates`), archived is NOT trash and still exports.
- Full backup (`buildExport(userId)`) already filtered trash correctly. The leaks were: `getExportStats` counted everything (Settings numbers + the Download button's enabled state), and `buildExport(userId, subjectId)` (Share > Download file, `/api/subjects/:id/export`, agent `readExport`/`hl_export`, `copySharedSubject`) only refused a subject trashed itself (via `getSubject`), not one inside a trashed folder.
- Fix: `subjectState(userId, subjectId)` in `server/src/library.ts` (null / active / archived / trashed, inherited). Used by `buildExport`, `readExport` (404), `shares.sharedRow` ("Share link not found"; restoring brings the link back). `getExportStats` now sums only non-trashed subjects, so it equals the backup's counts.
- Tests: `server/test/data/trash.test.ts`. Web needs no change: it only GETs `/api/export`, `/api/export/stats` and `<subject>/export`.
- Folder `position` values in a backup keep gaps where trashed siblings were (relative order is right, indexes/parents are consistent); not compacted on purpose, so re-export of an import stays identical.
Related: [[export-format-v2]], [[library-organisation]]
