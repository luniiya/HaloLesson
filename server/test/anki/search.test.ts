import { test, expect } from "bun:test";
import { Collection } from "../../src/anki/collection";
import { findNotes, notesInfo } from "../../src/anki/search";
import { buildCollection, SUBDECK_ID } from "./fixture";

test("search grammar, wildcards, card predicates, field excerpts, limits and hostile input", () => {
  const { path, cardIds } = buildCollection({
    notes: [
      { id: 1, fields: ["two words", "other"], tags: ["Root::Child"], deckId: SUBDECK_ID },
      { id: 2, fields: ["apple", "pear"] },
    ],
  });
  const col = new Collection(path);
  const find = (query: string) => findNotes(col, { query }).noteIds;
  for (const q of [
    '"two words"',
    "(apple OR words) -pear",
    "tag:root",
    "Front:tw*",
    "Back:oth_r",
    "nid:1",
    "cid:" + cardIds[0],
    "deck:Spanish -apple",
    "note:basic -nid:2",
  ])
    expect(find(q)).toEqual([1]);
  expect(find("is:new flag:0")).toEqual([1, 2]);
  col.db.run("UPDATE cards SET type=2,queue=2,due=0,flags=3 WHERE nid=1");
  expect(find("is:review is:due flag:3")).toEqual([1]);
  col.db.run("UPDATE cards SET type=1,queue=-1 WHERE nid=2");
  expect(find("is:learn is:suspended")).toEqual([2]);
  col.db.run("UPDATE cards SET queue=-3 WHERE nid=2");
  expect(find("is:buried")).toEqual([2]);
  expect(find("added:1")).toEqual([]);
  expect(find('"\' OR 1=1 --"')).toEqual([]);
  for (const q of ["prop:x", "re:x", "rated:1", "is:no", "(a", "a OR", "x ".repeat(51), "x".repeat(1001)]) expect(() => find(q)).toThrow();
  expect(notesInfo(col, { noteIds: [1], excerptChars: 3 })[0].fields?.Front).toEqual({ value: "two", truncated: true });
  col.close();
});
