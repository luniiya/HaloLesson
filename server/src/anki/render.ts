import { ankiCardDocument, type AnkiStudyCard, type AnkiSound } from "@halolesson/shared";
import { clozeOnly, renderCloze } from "./cloze";
import { stripped } from "./text";
import { renderMath } from "./math";
import { rewriteMedia } from "./media";
export { clozeNumbers } from "./cloze";
import type { NotetypeInfo } from "./collection";

export interface RenderInput {
  notetype: NotetypeInfo;
  ord: number;
  fields: string[]; // note fields in order
  tags: string;
  deckName: string;
}

export interface RenderedCard extends Pick<AnkiStudyCard, "sounds" | "typeAnswer"> {
  question: string;
  answer: string;
  css: string;
}

const escapeHtml = Bun.escapeHTML;

export function stripHtml(html: string) {
  return stripped(html.replace(/<br\s*\/?>/gi, " ").replace(/<(?:img|audio|video|source|object)\b[^>]*>/gi, "")).trim();
}

function furigana(text: string, mode: "furigana" | "kana" | "kanji") {
  return text.replace(/ ?([^ >]+?)\[(.+?)\]/g, (_, base: string, reading: string) => {
    if (mode === "kana") return reading;
    if (mode === "kanji") return base;
    return `<ruby><rb>${base}</rb><rt>${reading}</rt></ruby>`;
  });
}

interface Context {
  fields: Map<string, string>;
  ord: number;
  question: boolean;
  frontSide: string;
  result: RenderedCard;
}

function fieldValue(name: string, ctx: Context): string | undefined {
  if (name === "FrontSide") return ctx.question ? "" : ctx.frontSide;
  return ctx.fields.get(name);
}

function nonEmpty(name: string, ctx: Context) {
  const cloze = /^c(\d+)$/.exec(name);
  if (cloze && !ctx.fields.has(name)) return Number(cloze[1]) === ctx.ord + 1;
  const value = fieldValue(name, ctx);
  return value !== undefined && !/^(?:\s|<\/?(?:br|div) ?\/?>)*$/i.test(value);
}

function applyFilters(filters: string[], name: string, ctx: Context): string {
  let value = fieldValue(name, ctx);
  if (value === undefined) return `<span class="anki-missing">{{${escapeHtml(name)}}}</span>`;
  if (filters.includes("type")) {
    const expected = filters.includes("cloze") ? clozeOnly(value, ctx.ord) : value;
    ctx.result.typeAnswer ??= { expected: stripHtml(expected), ignoreAccents: filters.includes("nc") };
    return '<span class="anki-type"></span>';
  }
  // Filters run right to left, as in Anki.
  for (const filter of [...filters].reverse()) {
    if (filter.startsWith("tts ")) {
      value = "[anki:tts lang=" + filter.split(" ")[1] + "]" + value + "[/anki:tts]";
      continue;
    }
    switch (filter) {
      case "text":
        value = escapeHtml(stripHtml(value));
        break;
      case "cloze":
        value = renderCloze(value, ctx.ord, ctx.question);
        break;
      case "cloze-only":
        value = clozeOnly(value, ctx.ord);
        break;
      case "hint":
        value = stripHtml(value) ? `<details class="hint"><summary>Show ${escapeHtml(name)}</summary>${value}</details>` : "";
        break;
      case "furigana":
      case "kana":
      case "kanji":
        value = furigana(value, filter);
        break;
      default:
        // edit and unknown filters leave the text as is.
        break;
    }
  }
  return value;
}

type Node = { text: string } | { field: string; filters: string[] } | { section: string; negated: boolean; children: Node[] };

function parse(template: string): Node[] {
  const root: Node[] = [];
  const stack: Array<{ name: string; children: Node[] }> = [{ name: "", children: root }];
  const tag = /\{\{([\s\S]*?)\}\}/g;
  let last = 0;
  for (const match of template.matchAll(tag)) {
    const top = stack.at(-1)!;
    if (match.index! > last) top.children.push({ text: template.slice(last, match.index) });
    last = match.index! + match[0].length;
    const inner = match[1]!.trim();
    if (inner.startsWith("#") || inner.startsWith("^")) {
      const node: Node = { section: inner.slice(1).trim(), negated: inner.startsWith("^"), children: [] };
      top.children.push(node);
      stack.push({ name: node.section, children: node.children });
    } else if (inner.startsWith("/")) {
      // Close the matching section; ignore stray closers.
      const name = inner.slice(1).trim();
      let index = stack.length - 1;
      while (index > 0 && stack[index]!.name !== name) index--;
      if (index > 0) stack.length = index;
    } else if (inner.startsWith("!")) {
      continue;
    } else {
      const parts = inner.split(":");
      const field = parts.pop()!.trim();
      top.children.push({ field, filters: parts.map((part) => part.trim()) });
    }
  }
  if (last < template.length) stack.at(-1)!.children.push({ text: template.slice(last) });
  return root;
}

function renderNodes(nodes: Node[], ctx: Context): string {
  let out = "";
  for (const node of nodes) {
    if ("text" in node) out += node.text;
    else if ("field" in node) out += applyFilters(node.filters, node.field, ctx);
    else if (nonEmpty(node.section, ctx) !== node.negated) out += renderNodes(node.children, ctx);
  }
  return out;
}

export function renderCard(input: RenderInput): RenderedCard {
  const { notetype } = input;
  const template = notetype.cloze ? notetype.templates[0] : notetype.templates.find((entry) => entry.ord === input.ord);
  if (!template) throw new Error("This card's template is missing from the note type");
  const fields = new Map<string, string>();
  notetype.fields.forEach((name, index) => fields.set(name, input.fields[index] ?? ""));
  const subdeck = input.deckName.split("::").at(-1) ?? input.deckName;
  fields.set("Tags", escapeHtml(input.tags.trim()));
  fields.set("Type", escapeHtml(notetype.name));
  fields.set("Deck", escapeHtml(input.deckName));
  fields.set("Subdeck", escapeHtml(subdeck));
  fields.set("Card", escapeHtml(template.name));
  fields.set("CardFlag", "");
  const result: RenderedCard = {
    question: "",
    answer: "",
    css: rewriteMedia(notetype.css),
    sounds: { question: [], answer: [] },
    typeAnswer: null,
  };
  const base = { fields, ord: input.ord, result };
  const front = extract(renderNodes(parse(template.qfmt), { ...base, question: true, frontSide: "" }), "q", result.sounds.question);
  const back = extract(renderNodes(parse(template.afmt), { ...base, question: false, frontSide: front }), "a", result.sounds.answer);
  result.question = renderMath(rewriteMedia(front));
  result.answer = renderMath(rewriteMedia(back));
  return result;
}

function extract(html: string, side: "q" | "a", sounds: AnkiSound[]) {
  const clean = /<script/i.test(html)
    ? new HTMLRewriter()
        .on("script", {
          element: (e) => {
            e.remove();
          },
        })
        .transform(html)
    : html;
  return clean.replace(/\[sound:([^\]]+)\]|\[anki:tts\b([^\]]*)\]([^]*?)\[\/anki:tts\]/gi, (_, name, params, text) => {
    const index = sounds.length;
    if (name) sounds.push({ kind: "file", name: stripHtml(name).normalize() });
    else sounds.push({ kind: "tts", lang: /\blang=["']?([^\s"']+)/i.exec(params)?.[1], text: stripHtml(text) });
    return '<span class="anki-sound" data-side="' + side + '" data-index="' + index + '"></span>';
  });
}

export function cardDocument(body: string, css: string, ord: number, dark: boolean) {
  return ankiCardDocument({ body, css, ord, dark });
}
