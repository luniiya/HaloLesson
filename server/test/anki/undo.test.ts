import { test, expect } from "bun:test";
import { copyFileSync, mkdirSync } from "node:fs";
import { Collection } from "../../src/anki/collection";
import { answer } from "../../src/anki/review";
import { canUndo, clearUndo, undo } from "../../src/anki/undo";
import { ankiDir, mirrorPath } from "../../src/anki/store";
import { buildCollection } from "./fixture";

function setup(n = 1) {
  const userId = crypto.randomUUID();
  mkdirSync(ankiDir, { recursive: true });
  const { path, cardIds } = buildCollection({ newCards: n, reviewCards: 0 });
  copyFileSync(path, mirrorPath(userId));
  const col = new Collection(mirrorPath(userId));
  const now = Date.now();
  const grade = (i = 0) => answer(col, { cardId: cardIds[i], rating: 3, reps: 0, takenMs: 10 }, col.timing(Math.floor(now / 1000), 0), now);
  return { col, userId, grade, cardIds };
}
test("restores card and deletes only the actual colliding revlog id", () => {
  const { col, grade, cardIds } = setup(2);
  const before = col.card(cardIds[1]);
  grade();
  grade(1);
  undo(col);
  expect(col.card(cardIds[1])).toEqual(before);
  expect(col.db.query("SELECT cid FROM revlog").all()).toEqual([{ cid: cardIds[0] }]);
  undo(col);
  expect(canUndo(col)).toBeFalse();
  col.close();
});
test("refuses synced rows and clears history at sync start", () => {
  const { col, userId, grade } = setup();
  grade();
  col.db.run("UPDATE revlog SET usn=5");
  expect(() => undo(col)).toThrow("synced");
  clearUndo(userId);
  expect(() => undo(col)).toThrow("Nothing");
  col.close();
});
test("20 steps and stale card protection", () => {
  const { col, grade, cardIds } = setup(21);
  cardIds.forEach((_, i) => grade(i));
  for (let i = 0; i < 19; i++) undo(col);
  col.db.run("UPDATE cards SET flags=1");
  expect(() => undo(col)).toThrow("changed");
  expect(col.pendingCounts().revlog).toBe(2);
  col.db.run("UPDATE cards SET flags=0");
  undo(col);
  expect(canUndo(col)).toBeFalse();
  col.close();
});
test("undo removes a leech tag and restores the original note metadata", () => {
  const { col, cardIds } = setup();
  const id = cardIds[0],
    noteId = col.card(id)!.nid;
  col.db.run("UPDATE cards SET type=2,queue=2,due=20,ivl=10,factor=2500,lapses=7");
  const note = col.note(noteId);
  const now = Date.now();
  const result = answer(col, { cardId: id, rating: 1, reps: 0, takenMs: 10 }, col.timing(Math.floor(now / 1000), 0), now);
  expect(result.leeched).toBeTrue();
  expect(col.note(noteId)?.tags).toContain("leech");
  undo(col);
  expect(col.note(noteId)).toEqual(note);
  col.close();
});
