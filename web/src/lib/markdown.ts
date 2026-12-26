// A small, safe markdown reader for cheatsheets and exercise text. It only
// builds a tree of blocks; the renderer turns that into React elements, so no
// raw HTML from the text ever reaches the page. Supported: headings,
// paragraphs, bold, italic, strikethrough, inline code, fenced code (with an
// optional language, ```python), links (http, https, mailto), bullet and
// numbered lists (one level of nesting by indent), quotes, tables, rules.
// $$ blocks and inline math are left in the text for MathText to render.

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "rule" }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "list"; ordered: boolean; items: Array<{ text: string; children: Block[] }> }
  | { kind: "table"; head: string[]; rows: string[][] };

const HEADING = /^(#{1,4})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*```\s*([\w+#.-]*)/;
const FENCE_END = /^\s*```\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

export function parseMarkdown(source: string): Block[] {
  return parseLines(source.replace(/\r\n?/g, "\n").split("\n"));
}

function parseLines(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let index = 0;
  const startsBlock = (line: string, next?: string) =>
    HEADING.test(line) || FENCE.test(line) || RULE.test(line) || ITEM.test(line) || /^\s*>/.test(line) || line.trim() === "$$" || (line.includes("|") && next !== undefined && TABLE_DIVIDER.test(next));

  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.trim()) { index += 1; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE_END.test(lines[index]!)) body.push(lines[index++]!);
      index += 1;
      blocks.push({ kind: "code", lang: fence[1]!.toLowerCase(), text: body.join("\n") });
      continue;
    }
    if (line.trim() === "$$") {
      // A display equation: kept whole, even with blank lines inside.
      const body = [line];
      index += 1;
      while (index < lines.length && lines[index]!.trim() !== "$$") body.push(lines[index++]!);
      body.push("$$");
      index += 1;
      blocks.push({ kind: "paragraph", text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ kind: "heading", level: heading[1]!.length as 1 | 2 | 3 | 4, text: heading[2]! }); index += 1; continue; }
    if (RULE.test(line)) { blocks.push({ kind: "rule" }); index += 1; continue; }

    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index]!)) body.push(lines[index++]!.replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", blocks: parseLines(body) });
      continue;
    }

    if (line.includes("|") && index + 1 < lines.length && TABLE_DIVIDER.test(lines[index + 1]!)) {
      const head = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index]!.trim() && lines[index]!.includes("|")) rows.push(cells(lines[index++]!));
      blocks.push({ kind: "table", head, rows: rows.map((row) => head.map((_, column) => row[column] ?? "")) });
      continue;
    }

    const item = ITEM.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]!);
      const base = item[1]!.length;
      const items: Array<{ text: string; children: Block[] }> = [];
      while (index < lines.length) {
        const match = ITEM.exec(lines[index]!);
        if (!match || match[1]!.length > base + 1 || /\d/.test(match[2]!) !== ordered) break;
        const nested: string[] = [];
        index += 1;
        // Deeper-indented lines belong to this item (a nested list or a continuation).
        while (index < lines.length && lines[index]!.trim() && (ITEM.exec(lines[index]!)?.[1]!.length ?? 0) > base + 1) {
          nested.push(lines[index]!.slice(base + 2));
          index += 1;
        }
        items.push({ text: match[3]!, children: parseLines(nested) });
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index]!.trim() && !startsBlock(lines[index]!, lines[index + 1])) paragraph.push(lines[index++]!);
    blocks.push({ kind: "paragraph", text: paragraph.map((part) => part.trim()).join("\n") });
  }
  return blocks;
}

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong" | "em" | "del"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] };

const EMPHASIS = /(\*\*|__)(?=\S)(.+?)(?<=\S)\1|(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?!\*)|(?<![\w_])_(?=\S)(.+?)(?<=\S)_(?![\w_])|~~(?=\S)(.+?)(?<=\S)~~|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g;

// Emphasis and links. Math is split out by the renderer before this runs, so
// the * and _ inside an equation are never read as formatting.
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(EMPHASIS)) {
    if (match.index > last) out.push({ kind: "text", text: text.slice(last, match.index) });
    if (match[2] !== undefined) out.push({ kind: "strong", children: parseInline(match[2]) });
    else if (match[3] !== undefined) out.push({ kind: "em", children: parseInline(match[3]) });
    else if (match[4] !== undefined) out.push({ kind: "em", children: parseInline(match[4]) });
    else if (match[5] !== undefined) out.push({ kind: "del", children: parseInline(match[5]) });
    else out.push({ kind: "link", href: match[7]!, children: parseInline(match[6]!) });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

// Splits `text` on `code` spans first, so nothing inside backticks is read as math or formatting.
export function splitCode(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(/(`+)(.+?)\1/g)) {
    if (match.index > last) out.push({ kind: "text", text: text.slice(last, match.index) });
    out.push({ kind: "code", text: match[2]!.trim() });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}
