import type { Collection } from "./collection";
import { proto } from "./protoWriter";
import { fold, seconds } from "./text";

export function prepareWrites(col: Collection) {
  col.db.run("DROP INDEX IF EXISTS idx_decks_name");
  // Mirror-only provenance distinguishes newly authored notes from edits.
  col.db.run("CREATE TABLE IF NOT EXISTS hl_changes(kind TEXT,id INTEGER,created INTEGER, PRIMARY KEY(kind,id))");
}

export function mark(col: Collection, kind: "note" | "card", id: number, created = false) {
  col.db.run("INSERT INTO hl_changes VALUES(?,?,?) ON CONFLICT(kind,id) DO NOTHING", [kind, id, +created]);
}

export function nextId(col: Collection, table: "notes" | "cards" | "decks") {
  const id = Date.now();
  return col.db.query("SELECT 1 FROM " + table + " WHERE id=?").get(id)
    ? col.db.query<{ id: number }, []>("SELECT max(id)+1 id FROM " + table).get()!.id
    : id;
}

export function resolveDeck(col: Collection, ref: unknown) {
  const deck = col.decks().find((d) => (typeof ref === "string" ? fold(d.name) === fold(ref.trim()) : d.id === ref));
  if (!deck) throw new Error("Unknown deck. Use hl_anki_create_deck first");
  if (deck.filtered) throw new Error("Filtered decks are unavailable");
  return deck;
}

export function createDeck(col: Collection, input: { name?: unknown }) {
  if (typeof input.name !== "string" || /\p{Cc}/u.test(input.name)) throw new Error("Invalid deck name");
  const levels = input.name
    .normalize()
    .split("::")
    .map((s) => s.trim());
  if (levels.length > 10 || levels.some((s) => !s)) throw new Error("Use 1–10 nonempty deck levels");
  prepareWrites(col);
  return col.db.transaction(() => {
    const decks = col.decks();
    const createdParents: string[] = [];
    let name = "",
      deckId = 0,
      created = false;
    for (const [i, level] of levels.entries()) {
      name = name ? name + "::" + level : level;
      const match = decks.find((d) => fold(d.name) === fold(name));
      if (match) {
        if (match.filtered) throw new Error("Filtered decks are unavailable");
        name = match.name;
        deckId = match.id;
      } else {
        deckId = nextId(col, "decks");
        col.db.run("INSERT INTO decks(id,name,mtime_secs,usn,common,kind) VALUES(?,?,?,-1,?,?)", [
          deckId,
          name.replaceAll("::", "\x1f"),
          seconds(),
          proto([
            [1, { int: 1 }],
            [2, { int: 1 }],
          ]),
          proto([[1, { msg: proto([[1, { int: 1 }]]) }]]),
        ]);
        if (i === levels.length - 1) created = true;
        else createdParents.push(name);
      }
    }
    return { deckId, name, created, createdParents };
  })();
}
