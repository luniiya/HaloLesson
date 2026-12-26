import type { ItemKind, Library } from "@halolesson/shared";
import { entriesIn, entryParent, type Entry } from "./library";

// What dragging a circle on the main page does, as plain functions: drop on a
// folder moves it in (a plain move), drop on another subject swaps the two,
// drop between two circles inserts it there. Each ends up as one or two
// libraryApi.move calls (`index` counts every sibling, archived ones too, with
// the moved item lifted out, as the server does).

export interface Move {
  kind: ItemKind;
  id: string;
  parentId: string | null;
  index?: number;
}

// The index to insert `id` at so it lands right before `before`, or right after
// `after` when it goes last (`before` null).
export function gapIndex(library: Library, id: string, parentId: string | null, before: string | null, after: string | null): number {
  const siblings = entriesIn(library, parentId).filter((entry) => entry.item.id !== id);
  if (before) return Math.max(0, siblings.findIndex((entry) => entry.item.id === before));
  const last = after ? siblings.findIndex((entry) => entry.item.id === after) : -1;
  return last === -1 ? siblings.length : last + 1;
}

// A takes B's place and B takes A's, even across folders: A goes right before
// B, then B goes to where A was.
export function swapMoves(library: Library, a: Entry, b: Entry): Move[] {
  const parentA = entryParent(a);
  const parentB = entryParent(b);
  const indexA = entriesIn(library, parentA).findIndex((entry) => entry.item.id === a.item.id);
  const beforeB = entriesIn(library, parentB).filter((entry) => entry.item.id !== a.item.id).findIndex((entry) => entry.item.id === b.item.id);
  return [
    { kind: a.kind, id: a.item.id, parentId: parentB, index: beforeB },
    { kind: b.kind, id: b.item.id, parentId: parentA, index: indexA },
  ];
}

// The library as it will look once a move lands, so the circles don't jump
// back while the server catches up.
export function movedLocally(library: Library, { kind, id, parentId, index }: Move): Library {
  const order = entriesIn(library, parentId).map((entry) => entry.item.id).filter((other) => other !== id);
  order.splice(index ?? order.length, 0, id);
  const place = <T extends { id: string; position: number }>(item: T, parentKey: "parentId" | "folderId", isKind: boolean): T => {
    const position = order.indexOf(item.id);
    if (isKind && item.id === id) return { ...item, [parentKey]: parentId, position } as T;
    return position === -1 ? item : { ...item, position };
  };
  return {
    ...library,
    folders: library.folders.map((folder) => place(folder, "parentId", kind === "folder")),
    subjects: library.subjects.map((subject) => place(subject, "folderId", kind === "subject")),
  };
}

export const movedAll = (library: Library, moves: Move[]) => moves.reduce(movedLocally, library);
