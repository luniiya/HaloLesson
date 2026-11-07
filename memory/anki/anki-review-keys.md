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
