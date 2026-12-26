// Review statistics from the mirrored Anki collection's review log, bucketed
// by calendar day in the viewer's time zone (the same days haloLesson's own
// statistics use, not Anki's rollover hour).
import type { StatsAnki, StatsAnkiDay, StatsCombined, Stats } from "@halolesson/shared";
import type { Collection } from "./collection";
import { deckCounts } from "./review";

const DAY_MS = 24 * 60 * 60 * 1000;

interface RevlogRow {
  id: number;
  cid: number;
  ease: number;
  time: number;
  type: number;
}

export interface AnkiStatsInput {
  username: string;
  syncedAt: string | null;
  from: string; // YYYY-MM-DD, first day of the range
  to: string;
  tzOffset: number; // minutes, as Date#getTimezoneOffset
  nowMs: number;
}

const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + count * DAY_MS).toISOString().slice(0, 10);

function streaks(days: Set<string>, today: string) {
  let current = 0;
  for (let day = days.has(today) ? today : addDays(today, -1); days.has(day); day = addDays(day, -1)) current += 1;
  let longest = 0;
  let run = 0;
  let previous = "";
  for (const day of [...days].sort()) {
    run = previous && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return { current, longest };
}

// Real answers only: Anki also logs manual reschedules (ease 0, type 4 and 5).
const ANSWERS = "ease BETWEEN 1 AND 4 AND type BETWEEN 0 AND 3";

export function ankiStats(col: Collection, input: AnkiStatsInput): StatsAnki & { activeDays: Set<string> } {
  const offsetMs = input.tzOffset * 60 * 1000;
  const dayOf = (ms: number) => new Date(ms - offsetMs).toISOString().slice(0, 10);
  const fromMs = Date.parse(`${input.from}T00:00:00.000Z`) + offsetMs;
  const rows = col.db.query<RevlogRow, []>(`SELECT id, cid, ease, time, type FROM revlog WHERE ${ANSWERS} ORDER BY id`).all();

  const activeDays = new Set(rows.map((row) => dayOf(row.id)));
  const { current, longest } = streaks(activeDays, input.to);

  const daily = new Map<string, StatsAnkiDay>();
  for (let day = input.from; day <= input.to; day = addDays(day, 1)) daily.set(day, { date: day, reviews: 0, correct: 0, timeMs: 0 });
  const weekdays = Array.from({ length: 7 }, () => 0);
  const hours = Array.from({ length: 24 }, () => 0);
  const deckOfCard = new Map(col.db.query<{ id: number; did: number; odid: number }, []>("SELECT id, did, odid FROM cards").all().map((row) => [row.id, row.odid || row.did]));
  const perDeck = new Map<number, { reviews: number; correct: number; timeMs: number }>();
  let reviews = 0;
  let correct = 0;
  let timeMs = 0;
  let retained = 0;
  let reviewAnswers = 0;
  let newCards = 0;
  for (const row of rows) {
    if (row.id < fromMs) continue;
    const day = daily.get(dayOf(row.id));
    if (!day) continue;
    const right = row.ease > 1 ? 1 : 0;
    reviews += 1;
    correct += right;
    timeMs += row.time;
    if (row.type === 1) {
      reviewAnswers += 1;
      retained += right;
    }
    day.reviews += 1;
    day.correct += right;
    day.timeMs += row.time;
    const local = new Date(row.id - offsetMs);
    weekdays[(local.getUTCDay() + 6) % 7]! += 1;
    hours[local.getUTCHours()]! += 1;
    const deck = deckOfCard.get(row.cid);
    if (deck !== undefined) {
      const entry = perDeck.get(deck) ?? { reviews: 0, correct: 0, timeMs: 0 };
      entry.reviews += 1;
      entry.correct += right;
      entry.timeMs += row.time;
      perDeck.set(deck, entry);
    }
  }
  // Cards first studied in the range: their earliest answer is in it.
  const firstSeen = new Map<number, number>();
  for (const row of rows) if (!firstSeen.has(row.cid)) firstSeen.set(row.cid, row.id);
  for (const at of firstSeen.values()) if (at >= fromMs) newCards += 1;

  const decks = col.decks();
  const cardsPerDeck = new Map<number, number>();
  for (const deck of deckOfCard.values()) cardsPerDeck.set(deck, (cardsPerDeck.get(deck) ?? 0) + 1);
  const timing = col.timing(Math.floor(input.nowMs / 1000), input.tzOffset);
  const counts = deckCounts(col, timing).filter((deck) => deck.parentId === null);
  const due = counts.reduce(
    (sum, deck) => ({ newCount: sum.newCount + deck.newCount, learnCount: sum.learnCount + deck.learnCount, reviewCount: sum.reviewCount + deck.reviewCount }),
    { newCount: 0, learnCount: 0, reviewCount: 0 },
  );

  return {
    username: input.username,
    syncedAt: input.syncedAt,
    totals: {
      reviews,
      correct,
      timeMs,
      studyDays: [...daily.values()].filter((day) => day.reviews > 0).length,
      retention: reviewAnswers ? Math.round((retained / reviewAnswers) * 1000) / 1000 : null,
      newCards,
      currentStreak: current,
      longestStreak: longest,
      cards: deckOfCard.size,
    },
    due,
    daily: [...daily.values()],
    weekdays,
    hours,
    decks: decks
      .filter((deck) => !deck.filtered && (perDeck.has(deck.id) || cardsPerDeck.has(deck.id)))
      .map((deck) => ({ id: deck.id, name: deck.name, cards: cardsPerDeck.get(deck.id) ?? 0, ...(perDeck.get(deck.id) ?? { reviews: 0, correct: 0, timeMs: 0 }) }))
      .sort((a, b) => b.reviews - a.reviews || a.name.localeCompare(b.name)),
    activeDays,
  };
}

// haloLesson answers plus Anki reviews over the range. Streaks count a day
// active when either source has an answer on it.
export function combineStats(stats: Stats, anki: StatsAnki, ankiDays: Set<string>, haloDays: Set<string>): StatsCombined {
  const days = new Set([...haloDays, ...ankiDays]);
  const { current, longest } = streaks(days, stats.to);
  const active = new Set<string>();
  for (const day of stats.daily) if (day.answered > 0) active.add(day.date);
  for (const day of anki.daily) if (day.reviews > 0) active.add(day.date);
  return {
    answered: stats.totals.answered + anki.totals.reviews,
    correct: stats.totals.correct + anki.totals.correct,
    timeMs: stats.totals.timeMs + anki.totals.timeMs,
    activeDays: active.size,
    currentStreak: current,
    longestStreak: longest,
  };
}
