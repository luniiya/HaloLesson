---
name: search-bar
description: Spotlight-style search popup (Ctrl/Cmd+K) over the user's own library, pages and Anki decks; UI-only by the user's say-so
type: decision
---
*(as of 2026-11-07)* The user asked for a Spotlight-like universal search "only for user", opening as a popup over a blurred background, to jump to a skill or similar. I chose **Ctrl/Cmd+K** (the most common command-palette key).
- **UI only, no agent twin.** I read "(only for user btw)" as the explicit exception to the feature-parity rule in CLAUDE.md (see [[feature-parity-rule]]); agents already read the whole library. Tell the user if they meant something else.
- Server: `server/src/search.ts` (`searchLibrary`), route `GET /api/search?q=&limit=` (user session only). Finds folders, subjects, trackers, units and skills; never anything trashed (or inside a trashed folder); archived items are found, marked, and score 25 lower. Tests: `server/test/search/` (`bun run test:search`).
- Scoring is shared (`searchScore`/`searchTokens` in `packages/shared`): all words must match; exact > prefix > word start > inside; descriptions count a little; accents and case ignored.
- Web: `web/src/components/SearchPalette.tsx`, opened from `AppLayout` (Ctrl/Cmd+K toggles, a Search button in the sidebar and in the mobile header). It also matches app pages (with keywords like "dark mode", "backup") and Anki decks locally. Empty query shows recent picks (localStorage `halolesson:search-recent`, per device) and pages.
- Skills open as `/subjects/:id?skill=:id` (SubjectPage selects it, then drops the param); folders as `/?open=<ids>` (archived folders go to `/archive`).
- Blur: `.search-dialog` uses the same `backdrop-blur-sm` as the other popups (md was too strong, per the user).
- Not searched yet: exercise text.
