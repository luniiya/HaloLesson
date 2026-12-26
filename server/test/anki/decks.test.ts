import { expect, test } from "bun:test";
import { buildCollection } from "./fixture";
import { Collection } from "../../src/anki/collection";
import { deckCounts, studyQueue } from "../../src/anki/review";
import { ankiStats } from "../../src/anki/stats";

test("unicase preorder, virtual ancestors, case folding, filtered decks and stats", () => {
  const col = new Collection(
    buildCollection({
      decks: [
        { id: 1, name: "Default" },
        { id: 2, name: "default::Child" },
        { id: 3, name: "Spanish Extra" },
        { id: 4, name: "Spanish", collapsed: true },
        { id: 5, name: "SPANISH::Verbs" },
        { id: 6, name: "A::B::C::D::E" },
        { id: 7, name: "Filtered", filtered: true },
        { id: 8, name: "Spanish::10" },
        { id: 9, name: "Spanish::2" },
      ],
      notes: [
        { fields: ["a", "b"], deckId: 6 },
        { fields: ["x", "y"], deckId: 5 },
      ],
    }).path,
  );
  const nowMs = Date.now(),
    timing = col.timing(Math.floor(nowMs / 1000), 0);
  const rows = deckCounts(col, timing);
  expect(rows.map((d) => d.shortName)).toEqual([
    "A",
    "B",
    "C",
    "D",
    "E",
    "Default",
    "Child",
    "Filtered",
    "Spanish",
    "10",
    "2",
    "Verbs",
    "Spanish Extra",
  ]);
  expect(rows[0]).toMatchObject({ virtual: true, totalCards: 1, newCount: 1, parentId: null });
  expect(rows[4].depth).toBe(4);
  expect(rows[5].hasChildren).toBe(true);
  expect(rows[7].filtered).toBe(true);
  expect(rows[8]).toMatchObject({ collapsed: true, totalCards: 1, newCount: 1 });
  expect(rows[11].parentId).toBe(4);
  expect(() => studyQueue(col, 7, timing)).toThrow("Study this deck in Anki");
  const day = new Date(nowMs).toISOString().slice(0, 10);
  expect(ankiStats(col, { username: "test", syncedAt: null, from: day, to: day, tzOffset: 0, nowMs }).due.newCount).toBe(2);
  col.close();
});

function expectDeckOrder(names: string[]) {
  const decks = [...names].reverse().map((name, i) => ({ id: i + 2, name }));
  const col = new Collection(buildCollection({ decks, notes: [] }).path);
  try {
    expect(deckCounts(col, col.timing(Math.floor(Date.now() / 1000), 0)).map((row) => row.name)).toEqual(names);
  } finally {
    col.close();
  }
}

test("numbered courses and their descendants precede alphabetical decks", () => {
  expectDeckOrder([
    "0 - Cours",
    "0 - Cours::01 - Maths",
    "0 - Cours::02 - Physique",
    "0 - Cours::02 - Physique::Quantique",
    "1 - Archive",
    "Spanish",
    "Spanish::Verbs",
    "Spanish Extra",
  ]);
});

test("Anki unicase orders siblings independently within the numeric root", () => {
  expectDeckOrder([
    "0",
    "0::0 - biology",
    "0::0 - CS",
    "0::0 - maths",
    "0::road code",
    "0 - CS",
    "0 - history / geography",
    "0 - history / geography::WorldFlags+",
    "1 - me",
    "code route",
    "ß",
    "Zulu",
    "Économie",
  ]);
});
