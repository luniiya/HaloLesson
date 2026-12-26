import { test, expect } from "bun:test";
import { Collection } from "../../src/anki/collection";
import { changeCards } from "../../src/anki/cardActions";
import { canUndo, undo } from "../../src/anki/undo";
import { buildCollection, SUBDECK_ID } from "./fixture";

test("queue actions, flags, filtered failures, moves and web undo", () => {
  const {
    path,
    cardIds: [id, filtered],
  } = buildCollection();
  const col = new Collection(path);
  col.db.run("UPDATE cards SET odid=1 WHERE id=?", [filtered]);
  col.db.run("UPDATE cards SET flags=16,type=3,due=1500000000 WHERE id=?", [id]);
  const act = (action: string) => changeCards(col, { action, cardIds: [id, filtered], flag: 5 });
  expect(act("flag")).toMatchObject({ updated: 1, failed: 1 });
  expect(col.card(id)).toMatchObject({ mod: 0, flags: 21, usn: -1 });
  expect(act("flag").skipped).toBe(1);
  for (const [action, queue] of [
    ["suspend", -1],
    ["unsuspend", 1],
    ["bury", -3],
    ["unbury", 1],
  ] as const) {
    act(action);
    expect(col.card(id)?.queue).toBe(queue);
  }
  expect(canUndo(col)).toBe(false);
  changeCards(col, { cardIds: [id], action: "bury" }, false, true);
  undo(col);
  expect(col.card(id)?.queue).toBe(1);
  changeCards(col, { cardIds: [id], deck: SUBDECK_ID }, true);
  expect(col.card(id)?.did).toBe(SUBDECK_ID);
  col.close();
});
