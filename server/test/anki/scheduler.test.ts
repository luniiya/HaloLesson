// Reference values come from Anki 26.09 itself (Python `anki` package,
// get_scheduling_states) on the same card states, with fuzz off.
import { describe, expect, test } from "bun:test";
import {
  applyAnswer,
  buildContext,
  constrainedFuzzBounds,
  currentState,
  defaultDeckOptions,
  nextStates,
  type CardRow,
  type CardState,
  type DeckOptions,
  type Timing,
} from "../../src/anki/scheduler";

const DAY = 86_400;
const NOW = 1_794_056_337;
const TODAY = 100;
const timing: Timing = { now: NOW, daysElapsed: TODAY, nextDayAt: NOW + 5 * 3600 };
const FSRS_PARAMS = [0.3, 1.1, 2.9, 9.0, 6.1, 0.7, 2.8, 0.01, 1.7, 0.2, 0.9, 1.4, 0.07, 0.3, 1.5, 0.5, 2.1, 0.6, 0.15, 0.1, 0.2];

function card(fields: Partial<CardRow>): CardRow {
  return { id: 1, nid: 1, did: 1, ord: 0, mod: 0, usn: 0, type: 0, queue: 0, due: 1, ivl: 0, factor: 0, reps: 0, lapses: 0, left: 0, odue: 0, odid: 0, flags: 0, data: "", ...fields };
}

const scenarios: Record<string, Partial<CardRow>> = {
  new: {},
  learn1: { type: 1, queue: 1, due: NOW, left: 1, reps: 2 },
  rev_ontime: { type: 2, queue: 2, due: TODAY, ivl: 10, factor: 2500, reps: 5 },
  rev_late: { type: 2, queue: 2, due: TODAY - 5, ivl: 10, factor: 2300, reps: 5 },
  relearn1: { type: 3, queue: 1, due: NOW, ivl: 3, factor: 2000, reps: 8, lapses: 2, left: 1 },
};

function fsrsData(name: string) {
  if (name === "new") return "";
  const review = name.startsWith("rev");
  const daysAgo = name === "rev_late" ? 15 : review ? 10 : 0;
  return JSON.stringify({ s: review ? 12.5 : 1.3, d: 6.2, lrt: NOW - daysAgo * DAY });
}

const r4 = (value: number) => Math.round(value * 1e4) / 1e4;
function summary(state: CardState) {
  const memory = (m: { stability: number; difficulty: number } | null) => (m ? [r4(m.stability), r4(m.difficulty)] : null);
  if (state.kind === "learn") return { kind: "learn", remaining: state.remainingSteps, secs: state.scheduledSecs, mem: memory(state.memory) };
  if (state.kind === "review") return { kind: "review", days: state.scheduledDays, ease: r4(state.easeFactor), lapses: state.lapses, mem: memory(state.memory) };
  if (state.kind === "relearn") {
    return { kind: "relearn", remaining: state.learning.remainingSteps, secs: state.learning.scheduledSecs, days: state.review.scheduledDays, ease: r4(state.review.easeFactor), lapses: state.review.lapses, mem: memory(state.learning.memory) };
  }
  return { kind: state.kind };
}

function states(name: string, fsrs: boolean) {
  const options: DeckOptions = { ...defaultDeckOptions(), ...(fsrs ? { fsrsParams: FSRS_PARAMS, desiredRetention: 0.85 } : {}) };
  const row = card({ ...scenarios[name], data: fsrs ? fsrsData(name) : "" });
  const lrt = fsrs && row.data ? (JSON.parse(row.data) as { lrt: number }).lrt : null;
  const ctx = buildContext({ card: row, options, timing, fsrsEnabled: fsrs, fsrsShortTermWithSteps: false, lastReviewSecs: lrt })!;
  ctx.fuzz = null;
  const next = nextStates(currentState(row, options, timing), ctx);
  return { again: summary(next.again), hard: summary(next.hard), good: summary(next.good), easy: summary(next.easy) };
}

const learn = (remaining: number, secs: number, mem: number[] | null = null) => ({ kind: "learn", remaining, secs, mem });
const review = (days: number, ease: number, lapses: number, mem: number[] | null = null) => ({ kind: "review", days, ease, lapses, mem });
const relearn = (remaining: number, secs: number, days: number, ease: number, lapses: number, mem: number[] | null = null) => ({ kind: "relearn", remaining, secs, days, ease, lapses, mem });

describe("SM-2 next states match Anki", () => {
  test("new card", () => {
    expect(states("new", false)).toEqual({ again: learn(2, 60), hard: learn(2, 330), good: learn(1, 600), easy: review(4, 2.5, 0) });
  });
  test("last learning step", () => {
    expect(states("learn1", false)).toEqual({ again: learn(2, 60), hard: learn(1, 600), good: review(1, 2.5, 0), easy: review(4, 2.5, 0) });
  });
  test("review on time", () => {
    expect(states("rev_ontime", false)).toEqual({ again: relearn(1, 600, 1, 2.3, 1), hard: review(12, 2.35, 0), good: review(25, 2.5, 0), easy: review(33, 2.65, 0) });
  });
  test("review five days late", () => {
    expect(states("rev_late", false)).toEqual({ again: relearn(1, 600, 1, 2.1, 1), hard: review(12, 2.15, 0), good: review(29, 2.3, 0), easy: review(45, 2.45, 0) });
  });
  test("relearning", () => {
    expect(states("relearn1", false)).toEqual({ again: relearn(1, 600, 1, 2, 2), hard: relearn(1, 900, 3, 2, 2), good: review(3, 2, 2), easy: review(4, 2, 2) });
  });
});

describe("FSRS next states match Anki", () => {
  test("new card", () => {
    expect(states("new", true)).toEqual({
      again: learn(2, 60, [0.3, 6.1]),
      hard: learn(2, 330, [1.1, 5.0862]),
      good: learn(1, 600, [2.9, 3.0448]),
      easy: review(16, 2.5, 0, [9, 1]),
    });
  });
  test("last learning step", () => {
    expect(states("learn1", true)).toEqual({
      again: learn(2, 60, [0.4173, 8.4681]),
      hard: learn(1, 600, [1.3, 7.2977]),
      good: review(3, 2.5, 0, [1.3856, 6.1273]),
      easy: review(5, 2.5, 0, [2.5247, 4.9569]),
    });
  });
  test("review on time", () => {
    expect(states("rev_ontime", true)).toEqual({
      again: relearn(1, 600, 3, 2.3, 1, [1.6549, 8.4681]),
      hard: review(37, 2.35, 0, [20.3286, 7.2977]),
      good: review(51, 2.5, 0, [28.1573, 6.1273]),
      easy: review(82, 2.65, 0, [45.3803, 4.9569]),
    });
  });
  test("review late", () => {
    expect(states("rev_late", true)).toEqual({
      again: relearn(1, 600, 3, 2.1, 1, [1.73, 8.4681]),
      hard: review(42, 2.15, 0, [23.2125, 7.2977]),
      good: review(61, 2.3, 0, [33.9251, 6.1273]),
      easy: review(104, 2.45, 0, [57.4927, 4.9569]),
    });
  });
  test("a reviewed card without memory state is skipped, not guessed", () => {
    const row = card({ ...scenarios.rev_ontime, data: "" });
    const options = { ...defaultDeckOptions(), fsrsParams: FSRS_PARAMS };
    expect(buildContext({ card: row, options, timing, fsrsEnabled: true, fsrsShortTermWithSteps: false, lastReviewSecs: null })).toBeNull();
  });
});

describe("applying an answer", () => {
  test("Good on a review card writes the card and review log like Anki", () => {
    const options = defaultDeckOptions();
    const row = card(scenarios.rev_ontime!);
    const ctx = buildContext({ card: row, options, timing, fsrsEnabled: false, fsrsShortTermWithSteps: false, lastReviewSecs: null })!;
    ctx.fuzz = null;
    const current = currentState(row, options, timing);
    const next = nextStates(current, ctx);
    const answeredAt = NOW * 1000;
    const result = applyAnswer(row, current, next.good, 3, options, timing, false, answeredAt, 8000, () => 0);
    expect(result.card).toMatchObject({ type: 2, queue: 2, ivl: 25, due: TODAY + 25, factor: 2500, reps: 6, usn: -1, mod: NOW });
    expect(result.revlog).toEqual({ id: answeredAt, cid: 1, usn: -1, ease: 3, ivl: 25, lastIvl: 10, factor: 2500, time: 8000, type: 1 });
  });

  test("Again on a new card goes to learning with a negative revlog interval and capped time", () => {
    const options = defaultDeckOptions();
    const row = card({});
    const ctx = buildContext({ card: row, options, timing, fsrsEnabled: false, fsrsShortTermWithSteps: false, lastReviewSecs: null })!;
    const current = currentState(row, options, timing);
    const result = applyAnswer(row, current, nextStates(current, ctx).again, 1, options, timing, false, NOW * 1000, 999_999, () => 0);
    expect(result.card).toMatchObject({ type: 1, queue: 1, left: 2, due: NOW + 60 });
    expect(result.revlog).toMatchObject({ ease: 1, ivl: -60, type: 0, time: 60_000 });
    expect(JSON.parse(result.card.data)).toMatchObject({ pos: 1, lrt: NOW });
  });

  test("fuzz stays inside Anki's bounds", () => {
    // Anki: delta = 1 + 0.15 * 4.5 + 0.1 * 13 + 0.05 * 5 = 3.225 around 25.
    expect(constrainedFuzzBounds(25, 1, 36500)).toEqual([22, 28]);
    expect(constrainedFuzzBounds(1, 1, 36500)).toEqual([1, 1]);
  });
});
