import type { AnkiDeck } from "@halolesson/shared";
import { caseFold } from "unicode-case-folding";
import type { DeckInfo } from "./collection";

const key = (name: string) => caseFold(name.normalize("NFC"));

export function deckTree(decks: DeckInfo[]): AnkiDeck[] {
  const paths = new Map<string, AnkiDeck>();
  let virtualId = -1;
  function insert(name: string, deck?: DeckInfo) {
    const parts = name.split("::");
    const row: AnkiDeck = {
      id: deck?.id ?? virtualId--,
      name,
      shortName: parts.at(-1)!,
      depth: parts.length - 1,
      parentId: null,
      hasChildren: false,
      virtual: !deck,
      filtered: deck?.filtered ?? false,
      collapsed: deck?.collapsed ?? false,
      totalCards: 0,
      newCount: 0,
      reviewCount: 0,
      learnCount: 0,
    };
    paths.set(key(name), row);
    return row;
  }
  for (const deck of decks) insert(deck.name.replaceAll("\x1f", "::"), deck);
  // Map iteration visits newly synthesized ancestors too.
  for (const row of paths.values()) {
    if (!row.depth) continue;
    const prefix = row.name.slice(0, row.name.lastIndexOf("::"));
    const parent = paths.get(key(prefix)) ?? insert(prefix);
    parent.hasChildren = true;
    row.parentId = parent.id;
  }
  // Anki compares case-folded Unicode in lexical order (10 before 2).
  const sortKeys = new Map<number, Buffer>();
  const children = new Map<number | null, AnkiDeck[]>();
  for (const row of paths.values()) {
    sortKeys.set(row.id, Buffer.from(key(row.shortName)));
    const siblings = children.get(row.parentId) ?? [];
    siblings.push(row);
    children.set(row.parentId, siblings);
  }
  const ordered: AnkiDeck[] = [];
  const pending = (id: number | null) =>
    (children.get(id) ?? []).sort((a, b) => sortKeys.get(b.id)!.compare(sortKeys.get(a.id)!) || b.id - a.id);
  const stack = pending(null);
  while (stack.length) {
    const row = stack.pop()!;
    ordered.push(row);
    stack.push(...pending(row.id));
  }
  return ordered;
}
