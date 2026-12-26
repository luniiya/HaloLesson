import { normaliseReviewKey, type AnkiReviewKeys, type AnkiStudyQueue } from "@halolesson/shared";
export const fixedKeys: Record<string, string> = {
  Enter: "Show answer / Good",
  u: "Undo",
  z: "Undo",
  "Ctrl+Z": "Undo",
  r: "Replay audio",
  e: "Edit note",
  "-": "Bury card",
  "@": "Suspend card",
  "Ctrl+1–7": "Flag",
  "?": "Shortcuts",
  Escape: "Back to decks",
};
export function shortcut(key: string, ctrl: boolean, keys: AnkiReviewKeys, revealed: boolean) {
  key = normaliseReviewKey(key);
  if (ctrl) return key === "z" ? "Undo" : /^[1-7]$/.test(key) ? "flag" + key : null;
  const index = (["again", "hard", "good", "easy"] as const).findIndex((action) => keys[action] === key);
  if (index >= 0) return revealed ? index + 1 : "ignore";
  if (key === keys.show || key === "Enter") return revealed ? 3 : "show";
  return fixedKeys[key] ?? null;
}
export const initialReview = {
  queue: null as AnkiStudyQueue | null,
  revealed: false,
  typed: "",
  ratings: [] as number[],
  steps: [] as boolean[],
};
type Action =
  | { type: "next"; queue: AnkiStudyQueue; rating?: number; undo?: boolean }
  | { type: "show" }
  | { type: "type"; value: string }
  | { type: "refresh"; counts: AnkiStudyQueue["counts"] }
  | { type: "flag"; flag: number }
  | { type: "sync" }
  | { type: "change" };
export function reviewReducer(state: typeof initialReview, action: Action) {
  const q = state.queue;
  switch (action.type) {
    case "next":
      return {
        ...initialReview,
        queue: action.queue,
        ratings:
          action.undo && state.steps.at(-1)
            ? state.ratings.slice(0, -1)
            : action.rating
              ? [...state.ratings, action.rating]
              : state.ratings,
        steps: action.undo ? state.steps.slice(0, -1) : action.rating ? [...state.steps, true] : state.steps,
      };
    case "change":
      return { ...state, steps: [...state.steps, false] };
    case "show":
      return { ...state, revealed: true };
    case "type":
      return { ...state, typed: action.value };
    case "sync":
      return q?.canUndo ? { ...state, steps: [], queue: { ...q, canUndo: false } } : state;
    case "refresh":
      return q ? { ...state, queue: { ...q, counts: action.counts } } : state;
    case "flag":
      return q?.card ? { ...state, queue: { ...q, canUndo: true, card: { ...q.card, flag: action.flag } } } : state;
  }
}
