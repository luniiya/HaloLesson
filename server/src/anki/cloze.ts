type Node = string | Deletion;
interface Deletion {
  numbers: number[];
  body: Node[];
  hint?: string;
}

function parse(text: string) {
  const root: Deletion = { numbers: [], body: [] };
  const stack = [root];
  const tokens = /\{\{c(\d+(?:,\d+)*)::|::|\}\}/gi;
  let last = 0;
  function append(end: number) {
    const current = stack.at(-1)!;
    const part = text.slice(last, end);
    if (current.hint !== undefined) current.hint += part;
    else if (part) current.body.push(part);
  }
  for (const token of text.matchAll(tokens)) {
    const current = stack.at(-1)!;
    if (token[1] && current.hint === undefined && stack.length < 100) {
      append(token.index);
      stack.push({ numbers: token[1].split(",").map(Number), body: [] });
    } else if (stack.length > 1 && token[0] === "}}") {
      append(token.index);
      stack.pop();
      stack.at(-1)!.body.push(current);
    } else if (stack.length > 1 && token[0] === "::" && current.hint === undefined) {
      append(token.index);
      current.hint = "";
    } else continue;
    last = token.index + token[0].length;
  }
  append(text.length);
  return root.body;
}

function* deletions(nodes: Node[]): Generator<Deletion> {
  for (const node of nodes)
    if (typeof node !== "string") {
      yield node;
      yield* deletions(node.body);
    }
}

export function clozeNumbers(text: string): number[] {
  return [...new Set([...deletions(parse(text))].flatMap((d) => d.numbers))].sort((a, b) => a - b);
}

export function clozeOrdinals(fields: readonly string[]): number[] {
  return [...new Set(fields.flatMap(clozeNumbers))]
    .filter((n) => n > 0 && n <= 500)
    .sort((a, b) => a - b)
    .map((n) => n - 1);
}

function content(nodes: Node[]): string {
  return nodes.map((n) => (typeof n === "string" ? n : content(n.body))).join("");
}

export function clozeOnly(text: string, ord: number) {
  return [...new Set([...deletions(parse(text))].filter((d) => d.numbers.includes(ord + 1)).map((d) => content(d.body)))].join(", ");
}

function image(text: string, numbers: number[], active: boolean, question: boolean) {
  const [, shape, ...properties] = text.split(/(?<!\\):/);
  const cls = numbers.includes(0) ? "cloze" : !active ? "cloze-inactive" : question ? "cloze" : "cloze-highlight";
  const attrs = ["shape=" + shape, ...properties]
    .map((prop) => {
      const pair = /^([\w-]+)=(.*)$/.exec(prop);
      return pair ? " data-" + pair[1] + '="' + Bun.escapeHTML(pair[2].replace(/\\:/g, ":")) + '"' : "";
    })
    .join("");
  return '<div class="' + cls + '" data-ordinal="' + numbers.join(",") + '"' + attrs + "></div>";
}

export function renderCloze(text: string, ord: number, question: boolean) {
  const nodes = parse(text);
  if (![...deletions(nodes)].some((d) => d.numbers.includes(ord + 1))) return "";
  function render(parts: Node[]): string {
    return parts
      .map((node) => {
        if (typeof node === "string") return node;
        const active = node.numbers.includes(ord + 1);
        const body = render(node.body);
        if (body.startsWith("image-occlusion:")) return image(body, node.numbers, active, question);
        const value = active && question ? "[" + (node.hint || "...") + "]" : body;
        return (
          '<span class="' + (active ? "cloze" : "cloze-inactive") + '" data-ordinal="' + node.numbers.join(",") + '">' + value + "</span>"
        );
      })
      .join("");
  }
  return render(nodes).replace(/\\\([^]*?\\\)|\\\[[^]*?\\\]/g, (math) =>
    math.replace(/<span class="cloze" data-ordinal="[\d,]+">\[[^]*?\]<\/span>/g, question ? "[...]" : "$&").replace(/<[^>]*>/g, ""),
  );
}
