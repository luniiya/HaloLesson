---
name: cheatsheets
description: Per-skill markdown cheatsheet, openable a limited number of times per practice session; agent fills it only on request
type: decision
---

*(as of 2026-11-07)* User asked for a per-skill cheatsheet (markdown + LaTeX). Rules they set:
- Empty when a skill is created. The agent writes it only when the user asks, with what the user wants in it (prompt.ts and the MCP `cheatsheet` field say so). The user can also edit it.
- Practice header: a cheatsheet button left of the hearts showing openings left. Default allowance `ceil(sessionSize / 3)` per session (`cheatsheetUsesFor` in shared); per-skill setting `cheatsheetUses` (0 = off, null = default), next to hearts in Edit mode.
- View mode (SkillPreview, collapsible) vs Edit mode (MapEditor's `CheatsheetField`, write/preview tabs).

Built: skills.cheatsheet / cheatsheet_uses, practice_sessions.cheat_uses / cheat_left / cheat_exercise. `openCheatsheet` (POST /api/sessions/:id/cheatsheet) costs one use per question; reopening the same question is free, and a requeued wrong question costs again. Allowance fixed at session start. Export/import carry `cheatsheet` + `cheatsheetUses`; a file without a cheatsheet keeps yours on update. Renderer: `web/src/lib/markdown.ts` + `components/Markdown.tsx` (React elements only, no raw HTML, math via MathText). Tests: `server/test/practice/cheatsheet.test.ts`. See [[latex-math]], [[feature-parity-rule]].

*(as of 2026-11-07)* Same session: out-of-hearts screen shows "Try again" (same tier) instead of "Back to main menu"; clicking the orbit background no longer closes open folders, and closing a folder animates (`useLeavingNodes` in OrbitView).

*(as of 2026-11-07, later)* Main-page drag rules (user's proposal): drop on a subject swaps both (two moves, `swapMoves` in `web/src/lib/libraryMoves.ts`), drop between two circles inserts there (`gapIndex`, marker `.orbit-gap`), drop on a folder moves it in. Tests: `server/test/subjects/orbit-moves.test.ts`. Open folders are remembered in localStorage (`halolesson:open-folders`), the `?open=` URL param overrides it. Deployed with `docker compose up -d --build`.

*(as of 2026-11-07, later)* User rejected resending the whole cheatsheet to add one thing ("the agent must append, like your tool calls to edit files"). Added `editCheatsheet` (agent op + MCP `hl_edit_cheatsheet`, logic in `skillGraph.ts`): `append` adds a section after a blank line, `find` + `replace` swaps exact text (must match once unless `replaceAll`, empty replace deletes). putSkill's `cheatsheet` stays for a first write or a restart.
