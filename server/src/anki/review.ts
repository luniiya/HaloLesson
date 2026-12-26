import type { AnkiDeck, AnkiStudyCard as StudyCard, AnkiStudyQueue as StudyQueue } from "@halolesson/shared";
import { activeQueue, gather } from "./queue";
import { canUndo, recordUndo } from "./undo";
import type { Collection, DeckInfo } from "./collection";
import { renderCard } from "./render";
import {
  applyAnswer,
  buildContext,
  currentState,
  intervalSeconds,
  nextStates,
  parseCardData,
  type CardRow,
  type DeckOptions,
  type Timing,
} from "./scheduler";

type Rating = 1 | 2 | 3 | 4;

export function findDeck(col: Collection, deckId: number) {
  const decks = col.decks();
  const deck = decks.find((entry) => entry.id === deckId);
  if (!deck) throw new Error("Anki deck not found");
  if (deck.filtered) throw new Error("Study this deck in Anki");
  return { deck, decks };
}

export function deckCounts(col: Collection, timing: Timing): AnkiDeck[] {
  return gather(col, timing).rows;
}

function contextFor(col: Collection, card: CardRow, options: DeckOptions, timing: Timing) {
  const data = parseCardData(card.data);
  return buildContext({
    card,
    options,
    timing,
    fsrsEnabled: col.fsrsEnabled(),
    fsrsShortTermWithSteps: col.fsrsShortTermWithSteps(),
    lastReviewSecs: typeof data.lrt === "number" ? data.lrt : col.lastReviewSecs(card.id),
  });
}

// The card's home preset: its deck's, or the deck config for filtered cards.
function optionsForCard(col: Collection, decks: DeckInfo[], card: CardRow, preset?: ReturnType<Collection["deckOptions"]>) {
  const deck = decks.find((entry) => entry.id === card.did);
  if (!deck || deck.filtered || card.odid) throw new Error("Cards in filtered decks can only be studied in Anki itself");
  return { deck, options: deckOptionsWithRetention(col, deck, preset) };
}

function deckOptionsWithRetention(col: Collection, deck: DeckInfo, options = col.deckOptions(deck.configId ?? 1)) {
  // A deck's own desired retention overrides its preset (effective_desired_retention).
  return deck.desiredRetention !== null ? { ...options, desiredRetention: deck.desiredRetention } : options;
}

export function studyQueue(col: Collection, deckId: number, timing: Timing): StudyQueue {
  const { decks, target, card, preset } = gather(col, timing, deckId);
  const { row, later, skipped } = target!;
  const { newCount, learnCount, reviewCount } = row;
  return {
    deckId,
    deckName: row.name,
    counts: { newCount, learnCount, reviewCount },
    card: card ? studyCard(col, decks, card, timing, preset) : null,
    skipped,
    nextLearningAt: !card && Number.isFinite(later) ? later : null,
    canUndo: canUndo(col),
  };
}

function studyCard(
  col: Collection,
  decks: DeckInfo[],
  card: CardRow,
  timing: Timing,
  preset?: ReturnType<Collection["deckOptions"]>,
): StudyCard {
  const { deck, options } = optionsForCard(col, decks, card, preset);
  const ctx = contextFor(col, card, options, timing);
  if (!ctx) throw new Error("Open Anki once so it can prepare this card for FSRS");
  const current = currentState(card, options, timing);
  const states = nextStates(current, ctx);
  const note = col.note(card.nid);
  if (!note) throw new Error("The card's note is missing");
  const notetype = col.notetypes().get(note.mid);
  if (!notetype) throw new Error("The card's note type is missing");
  const rendered = renderCard({ notetype, ord: card.ord, fields: note.flds.split("\x1f"), tags: note.tags, deckName: deck.name });
  return {
    cardId: card.id,
    noteId: card.nid,
    deckId: deck.id,
    deckName: deck.name,
    reps: card.reps,
    flag: card.flags & 7,
    marked: note.tags.toLowerCase().split(" ").includes("marked"),
    autoplay: options.autoplay,
    typeAnswer: rendered.typeAnswer,
    sounds: rendered.sounds,
    question: rendered.question,
    answer: rendered.answer,
    css: rendered.css,
    ord: card.ord,
    kind: current.kind,
    intervals: [states.again, states.hard, states.good, states.easy].map((state) =>
      intervalSeconds(state, timing),
    ) as StudyCard["intervals"],
  };
}

export interface AnswerInput {
  cardId: number;
  rating: Rating;
  // The card's reps when it was shown, so a stale answer is refused.
  reps: number;
  takenMs: number;
}

export function answer(col: Collection, input: AnswerInput, timing: Timing, nowMs: number) {
  if (![1, 2, 3, 4].includes(input.rating)) throw new Error("Rating must be 1 (again), 2 (hard), 3 (good) or 4 (easy)");
  const card = col.card(input.cardId);
  if (!card) throw new Error("Anki card not found");
  if (card.reps !== input.reps) throw new Error("This card changed since it was shown. Load the next card again");
  const before = { ...card };
  card.queue = activeQueue(card, timing);
  if (card.queue < 0) throw new Error("This card is suspended or buried");
  const decks = col.decks();
  const { options } = optionsForCard(col, decks, card);
  const ctx = contextFor(col, card, options, timing);
  if (!ctx) throw new Error("Open Anki once so it can prepare this card for FSRS");
  const current = currentState(card, options, timing);
  const states = nextStates(current, ctx);
  const next = [states.again, states.hard, states.good, states.easy][input.rating - 1]!;
  const takenMs = Math.max(0, Math.min(Math.round(Number(input.takenMs) || 0), 24 * 3600 * 1000));
  const result = applyAnswer(card, current, next, input.rating, options, timing, col.fsrsEnabled(), nowMs, takenMs);
  const note = result.leeched ? col.note(card.nid) : null;
  const id = col.saveAnswer(result.card, result.revlog, result.leeched ? card.nid : null, Math.floor(nowMs / 1000));
  recordUndo(col, [before], note, id);
  return { leeched: result.leeched, suspended: result.card.queue === -1 };
}
