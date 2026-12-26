import type { Collection } from "./collection";
import type { CardRow } from "./scheduler";
import { mirrorPath } from "./store";

type Note = ReturnType<Collection["note"]>;
interface Step {
  before: CardRow[];
  after: CardRow[];
  note: Note;
  updated: Note;
  revlogId?: number;
}

// Mirror paths are unique per account and survive reopening the SQLite handle.
const stacks = new Map<string, Step[]>();
export function clearUndo(userId: string) {
  stacks.delete(mirrorPath(userId));
}
export function canUndo(col: Collection) {
  return !!stacks.get(col.path)?.length;
}

export function recordUndo(col: Collection, before: CardRow[], note: Note = null, revlogId?: number) {
  const steps = stacks.get(col.path) ?? [];
  steps.push({ before, after: before.map((card) => col.card(card.id)!), note, updated: note && col.note(note.id), revlogId });
  if (steps.length > 20) steps.shift();
  stacks.set(col.path, steps);
}

export function undo(col: Collection): void {
  const steps = stacks.get(col.path);
  const step = steps?.at(-1);
  if (!step) throw new Error("Nothing to undo");
  col.db.transaction(() => {
    const { note, updated, before, after, revlogId } = step;
    if (revlogId !== undefined && !col.db.run("DELETE FROM revlog WHERE id=? AND cid=? AND usn=-1", [revlogId, before[0].id]).changes)
      throw new Error("Cannot undo a synced review");
    for (const [i, card] of before.entries()) {
      if (!Bun.deepEquals(col.card(card.id), after[i])) throw new Error("Card changed since review");
      col.db.run(
        `UPDATE cards SET did=?, type=?, queue=?, due=?, ivl=?, factor=?, reps=?, lapses=?, left=?, mod=?, usn=?, data=?, flags=? WHERE id=?`,
        [
          card.did,
          card.type,
          card.queue,
          card.due,
          card.ivl,
          card.factor,
          card.reps,
          card.lapses,
          card.left,
          card.mod,
          card.usn,
          card.data,
          card.flags,
          card.id,
        ],
      );
    }
    if (note && !Bun.deepEquals(note, updated)) {
      if (!Bun.deepEquals(col.note(note.id), updated)) throw new Error("Note changed since review");
      col.db.run("UPDATE notes SET tags=?, mod=?, usn=? WHERE id=?", [note.tags, note.mod, note.usn, note.id]);
    }
  })();
  steps!.pop();
  if (!steps!.length) stacks.delete(col.path);
}
