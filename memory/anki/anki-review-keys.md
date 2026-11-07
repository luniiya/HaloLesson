---
name: anki-review-keys
description: Flashcard review keys (show/again/hard/good/easy) are configurable, saved per device in localStorage, with no agent op
type: decision
---
*(as of 2026-11-07)* The user asked to "configure the binds for ... easy again hard good".
- The keys are set in Settings > Anki > "Review keys" (`#keys`); the reviewer has a "Change keys" link.
- They are saved per device in localStorage `halolesson:anki-keys`, like the theme, because keyboards differ. They are not on the server, so there is no agent op: agents answer cards with a rating anyway.
- The defaults are Anki's: Space shows the answer (and answers Good once the answer is up), and 1/2/3/4 are Again/Hard/Good/Easy.
- Binding a key that another action holds swaps the two keys.
- The code is in web/src/lib/anki.ts.
- Open question for the user: should the keys sync per account instead?
Related: [[anki-link-feature]]

## Update *(as of 2026-11-07)*
The user answered the open question: the review keys follow the **account**, not the device.
- Stored in table `anki_review_keys` (user_id, JSON keys), separate from `anki_accounts`, so unlinking keeps them. Code: `server/src/anki/store.ts` (`getReviewKeys`/`saveReviewKeys`) and `updateReviewKeys` in `server/src/anki/index.ts`.
- They ride along in `AnkiStatus.reviewKeys`, so the web reads them from the shared status in `web/src/lib/anki.ts` (no more localStorage `halolesson:anki-keys`; old per-device keys are not migrated).
- Web: `PUT /api/anki/keys` `{ action, key }` or `{ reset: true }`. Agent parity: `PUT /api/agent/anki/keys` and MCP tool `hl_anki_set_review_key`; agents read them from `hl_anki_status`.
- Shared helpers (defaults, swap rule, unbindable keys) are in `packages/shared/src/index.ts`. The backup's `anki` object includes `reviewKeys` (informational: import does not restore the Anki link).
- Tests: `server/test/anki/keys.test.ts`.
Related: [[anki-agents-read-only]]
