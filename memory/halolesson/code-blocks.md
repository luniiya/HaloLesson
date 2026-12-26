---
name: code-blocks
description: Fenced code with syntax highlighting (highlight.js, lazy) in cheatsheets and exercise prompts/explanations; inline code everywhere
type: decision
---

*(as of 2026-11-11)* User asked for "code block support with syntax highlighting" on lessons and math. Before: cheatsheets had plain `<pre>` (lang tag dropped), exercises only had MathText (no markdown at all).
Built:
- Parser `web/src/lib/markdown.ts` keeps the fence language (`{ kind: "code", lang, text }`, lowercased); only a bare ``` closes a block.
- `web/src/lib/highlight.ts`: highlight.js 11.11.1 core + ~30 languages (aliases come along). Lazy-loaded by `components/CodeBlock.tsx` (own ~51 kB gz chunk). Unknown/no lang = plain. Only hljs output (escaped) is set as HTML.
- Practice: prompt (non fill_blanks) and explanation render through `Markdown` (classes `.practice-prompt`, `.practice-explanation`, single newlines kept); options, match/order chips, blank parts and "correct answer" use `InlineMarkdown` (inline code, math, emphasis).
- Token colors: GitHub light/dark palettes as `--code-*` vars on `.code-block` in app.css.
- Agents told in prompt.ts ("Code:" line, build-well bullet) and MCP prompt/explanation descriptions.
- Tests: `server/test/practice/code-blocks.test.ts`.
- bun on the host crashes (Illegal instruction); run bun via `docker run oven/bun:1-alpine` with `--user $(id -u):$(id -g)`.
See [[latex-math]], [[cheatsheets]].
