import type { Collection } from "./collection";
import { mark, resolveDeck } from "./deckWrites";
import { batch, idOf, runBatch, type Input } from "./notes";
import type { CardRow } from "./scheduler";
import { seconds } from "./text";
import { recordUndo } from "./undo";

export function changeCards(col: Collection, input: Input, move = false, web = false) {
  const target = move ? resolveDeck(col, input.deck) : null;
  const action = move ? "move" : input.action;
  if (!move && !["suspend", "unsuspend", "bury", "unbury", "flag"].some((a) => a === action)) throw new Error("Invalid card action");
  if (action === "flag" && !(idOf(input.flag) >= 0 && Number(input.flag) <= 7)) throw new Error("Expected flag 0–7");
  const before: CardRow[] = [];
  const result = runBatch(col, batch(input.cardIds, 500), false, (item) => {
    const id = idOf(item),
      card = col.card(id);
    if (!card) throw new Error("Card not found");
    if (card.odid) throw new Error("Card is in a filtered deck");
    let { did, queue, flags, left } = card;
    const { type, due } = card;
    if (target) {
      if (did !== target.id && (type === 1 || type === 3)) {
        const preset = col.deckOptions(target.configId ?? 1);
        left = Math.min(left, (type === 1 ? preset.learnSteps : preset.relearnSteps).length);
      }
      did = target.id;
    } else if (action === "flag") flags = (flags & ~7) | Number(input.flag);
    else if (action === "suspend") queue = -1;
    else if (action === "bury") queue = -3;
    else if (action === "unsuspend" ? queue === -1 : queue === -2 || queue === -3) queue = type === 0 || type === 2 ? type : due > 1e9 ? 1 : 3;
    const cardIds = [id];
    if (did === card.did && queue === card.queue && flags === card.flags) return { status: "skipped", cardIds };
    col.db.run("UPDATE cards SET did=?,queue=?,flags=?,left=?,mod=?,usn=-1 WHERE id=?", [
      did,
      queue,
      flags,
      left,
      action === "flag" ? card.mod : seconds(),
      id,
    ]);
    mark(col, "card", id);
    before.push(card);
    return { status: "updated", cardIds };
  });
  if (web && before.length) recordUndo(col, before);
  return result;
}
