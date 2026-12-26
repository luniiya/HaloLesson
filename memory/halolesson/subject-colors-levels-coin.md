---
name: subject-colors-levels-coin
description: 15 subject color presets in shared SUBJECT_COLOR_INFO, renamed level labels 6-8, coin look for medal skills, dialog tabs restyle
type: decision
---

*(as of 2026-11-07)* Requested by the user.
- Colors: `SUBJECT_COLOR_INFO` in `packages/shared` is the single source ([main, dark, light, default gradient end]); `SUBJECT_COLORS` derives from it. 15 presets (green, lime, teal, cyan, blue, indigo, purple, magenta, pink, red, coral, orange, yellow, brown, slate). Web swatches: `ColorSwatches`. Agent prompt/MCP enum derive from it too. Trackers use the same colors.
- Levels (self-rated 0-10): 5 Okay, 6 Confident, 7 Very good, 8 Excellent (my pick, user said "figure it out"), 9 Brilliant, 10 The best. "Decent" is gone.
- Medal skills (gold/silver/copper) get `.level-coin` (SkillNode): lighter rim, inner disc, diagonal light streaks, pale icon with offset shadow, per the Duolingo gold coin reference. Not visually checked (user tests UI).
- Edit-subject tabs use `.dialog-tabs/.dialog-tab` (segmented, with icons); they used to clash with the settings sidebar's `.settings-tab`.
- Tooling: host has no working bun (SIGILL, no AVX2) and no python3; run checks/tests via `docker run --rm --user 1000:1000 -e HOME=/tmp -v $PWD:/app -w /app oven/bun:1-alpine sh -c "bun run check"`.

Related: [[library-organisation]], [[subject-path-ui]]
