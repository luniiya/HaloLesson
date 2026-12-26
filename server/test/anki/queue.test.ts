import { expect, test } from "bun:test";
import { Collection } from "../../src/anki/collection";
import { answer, deckCounts, studyQueue } from "../../src/anki/review";
import { buildCollection, type FixtureOptions } from "./fixture";

const now = 1800000000;
const timing = { now, nextDayAt: now + 3600, daysElapsed: 30 };
function setup(options: FixtureOptions = {}) {
  const { path, cardIds } = buildCollection({
    decks: [
      { id: 2, name: "A", newLimit: 3 },
      { id: 3, name: "a::Z", newLimit: 1 },
      { id: 4, name: "A::B" },
    ],
    notes: [3, 3, 4, 4, 4, 4].map((deckId) => ({ fields: ["front", "back"], deckId })),
    ...options,
  });
  const col = new Collection(path);
  const enable = (key: string) => col.db.run("INSERT INTO config VALUES (?,0,0,'true')", [key]);
  return { col, cardIds, enable, queue: (id = 2) => studyQueue(col, id, timing) };
}
test("caps child then parent, optionally includes ancestors on direct study", () => {
  const { col, queue, enable } = setup();
  expect(deckCounts(col, timing).map((d) => d.newCount)).toEqual([3, 4, 1]);
  expect(queue().counts.newCount).toBe(3);
  expect(queue(3).counts.newCount).toBe(1);
  expect(queue(4).counts.newCount).toBe(4);
  enable("applyAllParentLimits");
  expect(queue(4).counts.newCount).toBe(3);
  col.close();
});
test("new answers use review allowance, interday learning first", () => {
  const { col, queue, enable, cardIds } = setup({ decks: [{ id: 2, name: "A", reviewLimit: 2 }], notes: [], newCards: 3, reviewCards: 2 });
  col.db.run("INSERT INTO revlog VALUES (?,?,0,3,-60,0,0,0,0)", [now * 1000, cardIds[0]]);
  col.db.run("UPDATE cards SET queue=3,type=1 WHERE id=?", [cardIds[4]]);
  expect(queue().counts).toEqual({ learnCount: 1, newCount: 0, reviewCount: 0 });
  enable("newCardsIgnoreReviewLimit");
  expect(queue().counts).toEqual({ learnCount: 1, newCount: 3, reviewCount: 1 });
  col.close();
});
test("yesterday's burials are read-only until answered", () => {
  const { col, queue, cardIds } = setup();
  col.db.run("UPDATE cards SET queue=-3,mod=?", [now]);
  expect(queue().card).toBeNull();
  col.db.run("UPDATE cards SET queue=-2,mod=? WHERE id=?", [now - 86400, cardIds[0]]);
  expect(queue().card?.cardId).toBe(cardIds[0]);
  expect(col.card(cardIds[0])?.queue).toBe(-2);
  const grade = (cardId: number) => answer(col, { cardId, rating: 3, reps: 0, takenMs: 10 }, timing, now * 1000);
  expect(() => grade(cardIds[1])).toThrow("buried");
  grade(cardIds[0]);
  expect(col.card(cardIds[0])?.queue).toBe(1);
  col.close();
});
test("due learning, then regular cards, then ahead, then nextLearningAt", () => {
  const { col, queue, cardIds } = setup();
  const learn = (due: number) => col.db.run("UPDATE cards SET queue=1,type=1,due=?,left=1 WHERE id=?", [due, cardIds[0]]);
  learn(now);
  expect(queue().card?.cardId).toBe(cardIds[0]);
  learn(now + 60);
  expect(queue().card?.kind).toBe("new");
  col.db.run("UPDATE cards SET queue=-1 WHERE queue=0");
  expect(queue().card?.cardId).toBe(cardIds[0]);
  learn(now + 1800);
  expect(queue()).toMatchObject({ card: null, nextLearningAt: now + 1800 });
  col.close();
});
test("gather by deck, lowest or highest position", () => {
  for (const [order, i] of [
    [0, 2],
    [1, 0],
    [2, 5],
  ]) {
    const { col, queue, cardIds } = setup({ presets: [{ id: 1, overrides: [[34, { int: order }]] }] });
    expect(queue().card?.cardId).toBe(cardIds[i]);
    col.close();
  }
});
test("template sort and review mix", () => {
  for (const mix of [1, 2]) {
    const { col, queue, cardIds } = setup({
      decks: [{ id: 2, name: "A" }],
      notes: [],
      newCards: 2,
      reviewCards: 1,
      presets: [{ id: 1, overrides: [[30, { int: mix }]] }],
    });
    col.db.run("UPDATE cards SET ord=1 WHERE id=?", [cardIds[0]]);
    expect(queue().card?.cardId).toBe(cardIds[mix === 1 ? 2 : 1]);
    col.close();
  }
});
test("sibling bury uses each child's preset and skips filtered cards", () => {
  const { col, queue, cardIds } = setup({
    decks: [
      { id: 2, name: "A" },
      { id: 3, name: "A::X", preset: 2 },
      { id: 4, name: "A::Y" },
    ],
    presets: [{ id: 2, overrides: [[27, { int: 1 }]] }],
    notes: [3, 4].map((deckId) => ({ fields: ["f", "b"], ords: [0, 1], deckId })),
  });
  expect(queue().counts.newCount).toBe(3);
  col.db.run("UPDATE cards SET odid=9 WHERE id=?", [cardIds[3]]);
  expect(queue().counts.newCount).toBe(2);
  col.close();
});
