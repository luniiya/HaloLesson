import { test, expect } from "bun:test";
import { renderMath } from "../../src/anki/math";

for (const [mode, examples] of [
  [0, ["\\(x\\)", "[$]x[/$]", "[LATEX]$x$[/LaTeX]", "<anki-mathjax>x</anki-mathjax>", "$x$"]],
  [
    1,
    [
      "\\[x\\]",
      "[$$]x[/$$]",
      "[latex]$$x$$[/latex]",
      '<anki-mathjax block="true">x</anki-mathjax>',
      "$$x$$",
      ...["displaymath", "equation"].map((env) => "[latex]\\begin{" + env + "}x\\end{" + env + "}[/latex]"),
    ],
  ],
] as const)
  for (const example of examples)
    test(example, () => {
      expect(renderMath(example)).toBe('<span class="anki-math" data-display="' + mode + '">x</span>');
    });
test("cleanup, chemistry and aligned math", () => {
  expect(renderMath("\\(a &lt; <b>b</b><!--ok--><br>c &gt; d &amp; e\\)")).toContain("a &lt; b\nc &gt; d &amp; e");
  expect(renderMath("[latex]\\begin{align}x&=y\\end{align}[/latex]")).toContain("\\begin{aligned}x&amp;=y\\end{aligned}");
  expect(renderMath("[latex]plain[/latex]")).toBe("plain");
  expect(renderMath("$\\ce{H2O}$")).toContain("\\ce{H2O}");
});
test("skip prices, boundaries, markup, escapes and unclosed delimiters", () => {
  for (const s of [
    "It costs $5 and $10",
    "$x$2",
    "$ x$",
    "$x $",
    "\\$x\\$",
    "$x<br>y$",
    "\\(x",
    "[latex]x",
    "$$x",
    '<a title="$x$">x</a>',
    ...["code", "pre", "style", "textarea", "script"].map((t) => "<" + t + ">$x$</" + t + ">"),
  ])
    expect(renderMath(s)).toBe(s);
});
