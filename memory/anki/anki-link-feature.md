---
name: anki-link-feature
description: Link an Anki account (AnkiWeb or self-hosted sync server), merged stats, review Anki cards in a Flashcards tab
type: decision
---
*(as of 2026-11-07)* User request: "connect to ur anki account on an anki server so u can do ur cards from web and any device ... so we can merge the stats of anki with halo lesson".
Decisions from the user *(as of 2026-11-07)*:
- Linking lives in Settings (Anki account section). Default server URL = AnkiWeb, custom URL allowed.
- A new "Flashcards" tab in the left nav, directly under Learn, visible ONLY when an Anki account is linked.
- Never store the Anki password (only the sync host key, encrypted, never returned to clients/agents/exports).
- The user explicitly asked for a visual check of this feature (exception to the no-visual-check rule).
- Anki stats are merged into the Statistics page, labelled as a separate source.
Related: [[user-anki-server]], [[anki-sync-protocol]], [[statistics]]
*(as of 2026-11-07)* The user cancelled the visual check mid-way ("nonono let testing for me"): they test the Anki UI themselves. Do not run a bwl check on it again unless they ask.
*(as of 2026-11-07)* The user asked for the Anki settings tab to go right below Appearance in Settings; done in SettingsLayout.tsx.
*(as of 2026-11-07)* Built and uncommitted:
- server: server/src/anki/ (sync, scheduler, render, stats, store) with REST /api/anki/* and MCP hl_anki_* tools
- web: FlashcardsPage, settings/AnkiSettings, an Anki section in StatsPage
- tests: server/test/anki (28 pass)
See [[anki-review-keys]].

## Update *(as of 2026-11-07)*
Agents are now read-only for Anki (no answer, sync or download): see [[anki-agents-read-only]]. Review keys follow the account: see [[anki-review-keys]].
*(as of 2026-12-26)* Wave 3 explicitly requests Playwright visual QA using an isolated temporary DATA_DIR and the local fake Anki fixture only.
*(as of 2026-12-26)* In Chromium QA, checking media through the parent iframe contentDocument before a physical click avoided Playwright sandbox console errors. Keep the card sandbox script-free. The status pill now reserves “Synced” for an idle account without pending changes or sync blockers.
*(as of 2026-12-26)* Wave 3 passed local Chromium review, undo, authoring, search, MCP and fake sync checks, with 207 server tests passing. The overhaul spec preserves plain [latex] content and supports wrapped [latex]$x^2$[/latex] math.
*(as of 2026-12-26)* Luniiya uses a root named `0` with many children, then other numbered roots. She wants a single compact deck table with aligned counts and click-to-study rows. Local Anki's unicase ordering puts 10 before 2 and folds ß to ss.
*(as of 2026-12-26)* Local fake-sync QA with 24 decks measured 41px rows in both themes and no overflow at 375px. The reference fixture matched a local Anki deck tree. 209 server tests passed.
