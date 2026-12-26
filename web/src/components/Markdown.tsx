import { Fragment, useMemo, type ReactNode } from "react";
import { parseInline, parseMarkdown, splitCode, type Block, type Inline } from "$lib/markdown";
import CodeBlock from "./CodeBlock";
import MathText, { splitMath } from "./MathText";

// Markdown (with LaTeX math) as React elements, for cheatsheets and exercise
// text. Nothing
// from the text is ever injected as HTML (only KaTeX and highlight.js output).

function marks(nodes: Inline[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text": return <Fragment key={index}>{node.text}</Fragment>;
      case "code": return <code key={index}>{node.text}</code>;
      case "strong": return <strong key={index}>{marks(node.children)}</strong>;
      case "em": return <em key={index}>{marks(node.children)}</em>;
      case "del": return <del key={index}>{marks(node.children)}</del>;
      case "link": return <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">{marks(node.children)}</a>;
    }
  });
}

// Code spans first, then math, then emphasis on the rest, so the * and _ in
// $a_1 * b_2$ stay math and nothing inside backticks is read as either.
type Piece = Inline | { kind: "math"; source: string };

function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  for (const part of splitCode(text)) {
    if (part.kind !== "text") { out.push(part); continue; }
    for (const piece of splitMath(part.text)) out.push(piece.math ? { kind: "math", source: piece.display ? `$$${piece.text}$$` : `$${piece.text}$` } : { kind: "text", text: piece.text });
  }
  return out;
}

function Inlines({ text }: { text: string }) {
  const parts = useMemo(() => pieces(text), [text]);
  return (
    <>
      {parts.map((part, index) => {
        if (part.kind === "code") return <code key={index}>{part.text}</code>;
        if (part.kind === "math") return <MathText key={index} text={part.source} />;
        return <Fragment key={index}>{marks(part.kind === "text" ? parseInline(part.text) : [part])}</Fragment>;
      })}
    </>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading": {
            const Tag = (["h1", "h2", "h3", "h4"] as const)[block.level - 1]!;
            return <Tag key={index}><Inlines text={block.text} /></Tag>;
          }
          case "paragraph": return <p key={index}><Inlines text={block.text} /></p>;
          case "code": return <CodeBlock key={index} text={block.text} lang={block.lang} />;
          case "rule": return <hr key={index} />;
          case "quote": return <blockquote key={index}><Blocks blocks={block.blocks} /></blockquote>;
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag key={index}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}><Inlines text={item.text} />{item.children.length > 0 && <Blocks blocks={item.children} />}</li>
                ))}
              </Tag>
            );
          }
          case "table": return (
            <div key={index} className="markdown-table">
              <table>
                <thead><tr>{block.head.map((cell, column) => <th key={column}><Inlines text={cell} /></th>)}</tr></thead>
                <tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, column) => <td key={column}><Inlines text={cell} /></td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
      })}
    </>
  );
}

export default function Markdown({ source, className = "" }: { source: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return <div className={`markdown ${className}`}><Blocks blocks={blocks} /></div>;
}

/** One line of text: inline code, math, bold/italic and links, no blocks. For answer options and the like. */
export function InlineMarkdown({ text }: { text: string }) {
  return <span className="markdown-inline"><Inlines text={text} /></span>;
}
