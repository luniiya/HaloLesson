import { test, expect } from "bun:test";
import { Collection } from "../../src/anki/collection";
import { createDeck, resolveDeck } from "../../src/anki/deckWrites";
import { buildCollection } from "./fixture";

test("unicase mirror, normalized ancestry, idempotency and filtered parents", () => {
  const col = new Collection(
    buildCollection({
      unicaseIndex: true,
      decks: [
        { id: 1, name: "Root" },
        { id: 2, name: "Filtered", filtered: true },
      ],
    }).path,
  );
  const make = (name: string) => createDeck(col, { name });
  const result = make("root :: New :: E\u0301");
  expect(result).toMatchObject({ created: true, createdParents: ["Root::New"], name: "Root::New::É" });
  expect(make("ROOT::new::é")).toMatchObject({ deckId: result.deckId, created: false });
  expect(col.db.query("SELECT hex(common) a,hex(kind) b,usn FROM decks WHERE id=?").get(result.deckId)).toEqual({
    a: "08011001",
    b: "0A020801",
    usn: -1,
  });
  for (const name of ["", "A::", "A\x1fB", "Filtered::Child", "A::".repeat(10) + "B"]) expect(() => make(name)).toThrow();
  expect(() => resolveDeck(col, "typo")).toThrow("hl_anki_create_deck");
  col.close();
});
