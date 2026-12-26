import { describe, expect, test } from "bun:test";
import { commit } from "../../src/agent/ops";
import { getLibrary, moveItem } from "../../src/library";
import { entriesIn } from "../../../web/src/lib/library";
import { gapIndex, movedAll, swapMoves } from "../../../web/src/lib/libraryMoves";
import { makeUser } from "../helpers";

// The main page's drag and drop: drop on a subject swaps, between two goes in
// between. The web computes the moves; here they run on the real server code.
const put = (userId: string, command: Record<string, unknown>) => commit(userId, { command }).result.id as string;

function setup() {
  const user = makeUser();
  const folder = put(user.id, { op: "putFolder", folder: { name: "F" } });
  const names: Record<string, string> = {};
  const make = (name: string, folderId: string | null) => { const id = put(user.id, { op: "putSubject", subject: { name, folderId } }); names[id] = name; return id; };
  const [a, b, c] = ["A", "B", "C"].map((name) => make(name, null)) as [string, string, string];
  const [x, y] = ["X", "Y"].map((name) => make(name, folder)) as [string, string];
  const order = (parentId: string | null) => entriesIn(getLibrary(user.id), parentId).map((entry) => names[entry.item.id] ?? "F");
  const entry = (id: string) => entriesIn(getLibrary(user.id), null).concat(entriesIn(getLibrary(user.id), folder)).find((item) => item.item.id === id)!;
  return { user, folder, a, b, c, x, y, order, entry };
}

describe("orbit drag and drop", () => {
  test("dropping on a subject swaps the two, in either direction", () => {
    const { user, a, c, order, entry } = setup();
    expect(order(null)).toEqual(["F", "A", "B", "C"]);
    for (const move of swapMoves(getLibrary(user.id), entry(a), entry(c))) moveItem(user.id, move.kind, move.id, move.parentId, move.index);
    expect(order(null)).toEqual(["F", "C", "B", "A"]);
    for (const move of swapMoves(getLibrary(user.id), entry(a), entry(c))) moveItem(user.id, move.kind, move.id, move.parentId, move.index);
    expect(order(null)).toEqual(["F", "A", "B", "C"]);
  });

  test("swapping across folders trades places and folders", () => {
    const { user, a, x, order, entry } = setup();
    const moves = swapMoves(getLibrary(user.id), entry(a), entry(x));
    for (const move of moves) moveItem(user.id, move.kind, move.id, move.parentId, move.index);
    expect(order(null)).toEqual(["F", "X", "B", "C"]);
    expect(order(entry(a).kind === "subject" ? (entry(a).item as { folderId: string | null }).folderId : null)).toEqual(["A", "Y"]);
  });

  test("the optimistic result matches what the server does", () => {
    const { user, a, c, x, entry } = setup();
    for (const target of [c, x]) {
      const moves = swapMoves(getLibrary(user.id), entry(a), entry(target));
      const local = movedAll(getLibrary(user.id), moves);
      for (const move of moves) moveItem(user.id, move.kind, move.id, move.parentId, move.index);
      const real = getLibrary(user.id);
      const where = (library: typeof real) => library.subjects.map((subject) => [subject.name, subject.folderId, subject.position]).sort();
      expect(where(local)).toEqual(where(real));
    }
  });

  test("dropping between two circles inserts there, also past the ends", () => {
    const { user, a, b, c, order, entry } = setup();
    const lib = () => getLibrary(user.id);
    // A between B and C.
    moveItem(user.id, "subject", a, null, gapIndex(lib(), a, null, c, b));
    expect(order(null)).toEqual(["F", "B", "A", "C"]);
    // C to the very front, then to the very end.
    moveItem(user.id, "subject", c, null, gapIndex(lib(), c, null, entry(b).item.id, null));
    expect(order(null)).toEqual(["F", "C", "B", "A"]);
    moveItem(user.id, "subject", c, null, gapIndex(lib(), c, null, null, a));
    expect(order(null)).toEqual(["F", "B", "A", "C"]);
  });

  test("a gap can open another folder's row", () => {
    const { user, a, x, y, folder, order } = setup();
    moveItem(user.id, "subject", a, folder, gapIndex(getLibrary(user.id), a, folder, y, x));
    expect(order(folder)).toEqual(["X", "A", "Y"]);
  });
});
