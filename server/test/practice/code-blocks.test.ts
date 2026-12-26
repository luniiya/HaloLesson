import { describe, expect, test } from "bun:test";
import { parseMarkdown } from "../../../web/src/lib/markdown";
import { highlight } from "../../../web/src/lib/highlight";

// Fenced code in cheatsheets and exercise text: the language tag is kept and
// the highlighter only ever wraps escaped code in hljs spans.

describe("fenced code", () => {
  test("keeps the language, lowercased, and the body as written", () => {
    expect(parseMarkdown("```Python\ndef f(x):\n    return *x\n```")).toEqual([{ kind: "code", lang: "python", text: "def f(x):\n    return *x" }]);
  });

  test("no tag is plain code; only a bare fence closes the block", () => {
    const [block, after] = parseMarkdown("```\nprint('```js inside')\n```js\n```\nafter");
    expect(block).toEqual({ kind: "code", lang: "", text: "print('```js inside')\n```js" });
    expect(after).toEqual({ kind: "paragraph", text: "after" });
  });

  test("ends a paragraph and keeps symbol languages", () => {
    expect(parseMarkdown("What does this print?\n```c++\nint a;\n```").map((block) => block.kind === "code" ? block.lang : block.kind)).toEqual(["paragraph", "c++"]);
  });
});

describe("highlight", () => {
  test("colors known languages and aliases", () => {
    expect(highlight("def f(): pass", "python")).toContain('<span class="hljs-keyword">def</span>');
    expect(highlight("const a = 1", "js")).toContain('<span class="hljs-keyword">const</span>');
  });

  test("escapes the code, so markup in it stays text", () => {
    const html = highlight('x = "<img src=x onerror=alert(1)>"', "python")!;
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  test("unknown or missing language falls back to plain text", () => {
    expect(highlight("anything", "klingon")).toBeNull();
    expect(highlight("anything", "")).toBeNull();
  });
});
