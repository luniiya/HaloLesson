---
name: anki-agents-read-only
description: Agents may only look at Anki (status, decks, next card) and set review keys; they can't answer cards, sync or download
type: decision
---
*(as of 2026-11-07)* The user said agents must NOT answer Anki cards or sync ("no they shouldnt"). This is an explicit exception to the feature-parity rule in CLAUDE.md.
- Removed: `hl_anki_answer`, `hl_anki_sync`, `hl_anki_download`, and the REST routes `POST /api/agent/anki/answer|sync|download`. The web app keeps all of them.
- Kept for agents: `hl_anki_status`, `hl_anki_decks`, `hl_anki_next_card` (read-only, opens the mirror without write), and `hl_anki_set_review_key`.
- I also removed agent *download* (it contacts the sync server and is a form of sync); the user only named answer and sync, so tell them if they want it back.
- Question 2 (should link/unlink/discard be people-only) was left unanswered; they already are: linking needs the password and agents never had link/unlink/discard.
- The user will test against their real server (anki.luniiya.me) themselves; do not send reviews there. See [[user-anki-server]].
Related: [[anki-link-feature]], [[anki-review-keys]]

## Update *(as of 2026-12-26)*
The user changed the policy for authoring: agents SHOULD be able to add notes, create decks/sub-decks, search and inspect notes, update fields/tags, and move/suspend/bury/flag cards through the mirror (`usn = -1`, sent by the user's own next sync). Web UI needs the same features. Answering cards and syncing stay human-only. Specified in `ANKI_OVERHAUL_SPEC.md` Track C; not built yet. See [[anki-mirror-writes]].
