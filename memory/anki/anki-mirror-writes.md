---
name: anki-mirror-writes
description: What bun:sqlite can and can't write in a real Anki collection (unicase), and the applyChanges deck format a real server accepts
type: reference
---
*(as of 2026-12-26, tested with Anki 26.11 and a localhost sync server with fake data)*
- INSERT/rename in `decks` fails with "no such collation sequence: unicase" because of the index `idx_decks_name`. `DROP INDEX idx_decks_name` on the mirror fixes it (the mirror is never uploaded). The test fixture lacks that index, so tests don't show the problem.
- The `tags` table can't be read or written by SQL; read it with `readWithoutRowidTable`, send new tags in `applyChanges.tags`.
- `notes`, `cards`, `graves`, `config` inserts and `UPDATE decks SET usn` work.
- New decks must go in `applyChanges.decks[0]` as schema-11 JSON; a deck, sub-deck, note, card and tag pushed that way passed the sanity check and Anki's Check Database.
- Full plan: `ANKI_OVERHAUL_SPEC.md` (repo root).
Related: [[anki-sync-protocol]], [[anki-agents-read-only]]
