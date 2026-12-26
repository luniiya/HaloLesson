---
name: mcp-authoring-overhaul
description: Spec for the 8-point agent report (patch exercises, replace guard, outline reads, transfer links, lint, groups, author notes)
type: project
---

*(as of 2026-12-26)* An AI client filed an 8-point `[agent report]` after building 21 skills / 888 exercises. The user asked for all of it to be fixed. The spec is `MCP_AUTHORING_OVERHAUL_SPEC.md` in the repo root; nothing is implemented yet.
- Order: step 0 foundation (one worker), then three parallel workers (A backend/MCP, B lint/files/sessions, C web), then integration. File ownership is in section 11.
- Two defaults await the user's word: `putSkill` refuses to drop exercises without `replace: true`; author notes are left out of shares and single-subject exports.
- No web exercise editor, because of the user's earlier decision in [[skill-graph-vision]].
- Found while reading: multiple-choice options are never shuffled in practice; deleting the current exercise of an active session jams that session (fix is in the spec).

*(as of 2026-12-26)* Host bun 1.4.5 runs the server tests fine (237 pass) and the server typecheck is clean, so docker isn't needed for tests. This replaces the "host bun crashes" remark in [[code-blocks]].

Related: [[feature-parity-rule]], [[export-format-v2]], [[agent-connect-design]]

*(as of 2026-12-26)* Tracks A–C integrated. AgentError lives in server/src/errors.ts. server/test/authoring/endToEnd.test.ts covers the 60-exercise MCP report, group order, preserved attempts, private notes, explicit replacement and one-use transfers. The full server suite passed (264 tests).
