import type { AnkiDeck } from "@halolesson/shared";
import type { Collection, DeckInfo } from "./collection";
import { deckTree } from "./decks";
import { memoryOf, parseCardData, type CardRow, type Timing } from "./scheduler";

export function activeQueue(card: Pick<CardRow, "queue" | "mod" | "type" | "due">, timing: Timing) {
  if ((card.queue === -2 || card.queue === -3) && card.mod < timing.nextDayAt - 86400) {
    if (card.type === 1 || card.type === 3) return card.due > 1_000_000_000 ? 1 : 3;
    return card.type;
  }
  return card.queue;
}

type Candidate = Pick<CardRow, "id" | "did" | "nid" | "due" | "ord" | "queue" | "mod" | "type" | "data">;
type Options = ReturnType<Collection["deckOptions"]>;
function bucket(row: AnkiDeck, rank: number, deck?: DeckInfo, options?: Options) {
  return {
    row,
    rank,
    deck,
    options,
    doneNew: 0,
    doneReview: 0,
    skipped: 0,
    fresh: [] as Candidate[],
    reviews: [] as Candidate[],
    interday: [] as Candidate[],
    learning: [] as Candidate[],
    later: Infinity,
  };
}
type Bucket = ReturnType<typeof bucket>;

function allowance(b: Bucket, today: number, ignore: boolean) {
  const d = b.deck;
  if (!d || !b.options) return { review: Infinity, fresh: Infinity };
  const reviews = d.reviewLimitToday?.today === today ? d.reviewLimitToday.limit : (d.reviewLimit ?? b.options.reviewsPerDay);
  const fresh = d.newLimitToday?.today === today ? d.newLimitToday.limit : (d.newLimit ?? b.options.newPerDay);
  return { review: Math.max(0, reviews - b.doneReview - (ignore ? 0 : b.doneNew)), fresh: Math.max(0, fresh - b.doneNew) };
}

function cap(b: Bucket, limits: ReturnType<typeof allowance>, ignore: boolean) {
  b.interday.length = Math.min(b.interday.length, limits.review);
  const remaining = limits.review - b.interday.length;
  b.reviews.length = Math.min(b.reviews.length, remaining);
  b.fresh.length = Math.min(b.fresh.length, limits.fresh, ignore ? Infinity : remaining - b.reviews.length);
}

function bury(q: number, options: Options) {
  return q === 0 ? options.buryNew : q === 2 ? options.buryReviews : q === 3 && options.buryInterdayLearning;
}

const due = (a: Candidate, b: Candidate) => a.due - b.due || a.id - b.id;

// Only the head of Anki's proportional interleaving is needed for /next.
// Unknown mix values use the default (0), alongside after (1) and before (2).
function first(a: Candidate | undefined, n: number, b: Candidate | undefined, m: number, mix: number) {
  if (!a || !b) return a ?? b;
  return mix === 2 || (mix !== 1 && m > n) ? b : a;
}

type Budget = ReturnType<typeof allowance>;

function orderCards(b: Bucket, buckets: Map<number, Bucket>, ignore: boolean, path?: Map<Bucket, Budget[]>) {
  const order = b.options?.gather;
  // Random gather (3/4/5) falls back to deck order.
  b.fresh.sort(
    (a, c) =>
      (order === 1 || order === 2 ? 0 : buckets.get(a.did)!.rank - buckets.get(c.did)!.rank) ||
      (order === 2 ? c.due - a.due : a.due - c.due) ||
      a.ord - c.ord ||
      a.id - c.id,
  );
  b.learning.sort(due);
  b.interday.sort(due);
  b.reviews.sort(due);
  const siblings = new Set(b.learning.map((c) => c.nid));
  for (const list of [b.interday, b.reviews, b.fresh]) {
    let n = 0;
    for (const c of list) {
      const opts = buckets.get(c.did)!.options!;
      if (siblings.has(c.nid) && bury(c.queue, opts)) continue;
      if (path) {
        const budgets = path.get(buckets.get(c.did)!)!;
        const fresh = c.queue === 0;
        const review = !fresh || !ignore;
        if (budgets.some((v) => (fresh && !v.fresh) || (review && !v.review))) continue;
        for (const v of budgets) {
          if (fresh) v.fresh--;
          if (review) v.review--;
        }
      }
      siblings.add(c.nid);
      list[n++] = c;
    }
    list.length = n;
  }
}

export function gather(col: Collection, timing: Timing, selected?: number) {
  const decks = col.decks();
  const byId = new Map(decks.map((d) => [d.id, d]));
  const rows = deckTree(decks);
  const presets = new Map<number, Options>();
  const buckets = new Map<number, Bucket>();
  for (const [rank, row] of rows.entries()) {
    const d = byId.get(row.id);
    const id = d?.configId;
    if (id != null && !presets.has(id)) presets.set(id, col.deckOptions(id));
    buckets.set(row.id, bucket(row, rank, d, id == null ? undefined : presets.get(id)));
  }
  const target = selected === undefined ? undefined : buckets.get(selected);
  if (selected !== undefined && !target?.deck) throw new Error("Anki deck not found");
  if (target?.row.filtered) throw new Error("Study this deck in Anki");
  const parent = (b: Bucket) => (b.row.parentId === null ? undefined : buckets.get(b.row.parentId));
  const ignore = col.config<boolean>("newCardsIgnoreReviewLimit") === true;
  const allParents = col.config<boolean>("applyAllParentLimits") === true;
  const fsrs = col.fsrsEnabled();
  const ahead = timing.now + col.learnAheadSecs();
  loadCandidates(col, timing, buckets, fsrs, ahead);
  // Roll up the daily totals first. Ancestors above the selected deck may
  // need to charge answers in other subtrees against its remaining budget.
  for (let i = rows.length - 1; i >= 0; i--) {
    const b = buckets.get(rows[i].id)!;
    const p = parent(b);
    if (!p) continue;
    p.row.totalCards += b.row.totalCards;
    p.doneNew += b.doneNew;
    p.doneReview += b.doneReview;
    p.skipped += b.skipped;
    p.later = Math.min(p.later, b.later);
  }
  const limits = new Map([...buckets.values()].map((b) => [b, allowance(b, timing.daysElapsed, ignore)]));
  // For a single study session, retain all candidates until gathering in
  // selected-deck order. A sibling skipped in one child can free a slot there.
  const path = new Map<Bucket, Budget[]>();
  if (target) {
    for (const b of buckets.values()) {
      if (b === target) {
        const budgets = [limits.get(b)!];
        if (allParents) for (let p = parent(b); p; p = parent(p)) budgets.push(limits.get(p)!);
        path.set(b, budgets);
      } else {
        const ancestors = path.get(parent(b)!);
        if (!ancestors) continue;
        path.set(b, [limits.get(b)!, ...ancestors]);
        for (const k of ["learning", "interday", "reviews", "fresh"] as const) {
          for (const c of b[k]) target[k].push(c);
        }
      }
    }
  }
  // With no selection, each child contributes only its capped totals.
  for (let i = rows.length - 1; i >= 0; i--) {
    const b = buckets.get(rows[i].id)!;
    if (target && b !== target) continue;
    orderCards(b, buckets, ignore, target ? path : undefined);
    if (target) break;
    cap(b, limits.get(b)!, ignore);
    const p = parent(b);
    if (!p) continue;
    for (const k of ["learning", "interday", "reviews", "fresh"] as const) {
      for (const c of b[k]) p[k].push(c);
    }
  }
  for (const b of buckets.values()) {
    if (!target && allParents) for (let p = parent(b); p; p = parent(p)) cap(b, limits.get(p)!, ignore);
    b.row.newCount = b.fresh.length;
    b.row.reviewCount = b.reviews.length;
    b.row.learnCount = b.learning.length + b.interday.length;
  }
  let next: Candidate | undefined;
  if (target?.options) {
    const { learning, interday, reviews, fresh, options } = target;
    // Random sorts (2-4) fall back to template order, 1 preserves gather order.
    if (options.sort !== 1) fresh.sort((a, b) => a.ord - b.ord);
    const review = first(reviews[0], reviews.length, interday[0], interday.length, options.interdayMix);
    next =
      learning[0]?.due <= timing.now
        ? learning[0]
        : (first(review, reviews.length + interday.length, fresh[0], fresh.length, options.mix) ?? learning[0]);
  }
  const card = next && col.card(next.id);
  if (card && next) card.queue = next.queue;
  return {
    decks,
    rows: rows.filter((r) => !(rows.length > 1 && r.id === 1 && r.name === "Default" && !r.totalCards && !r.hasChildren)),
    target,
    card,
    preset: card ? buckets.get(card.did)?.options : undefined,
  };
}

function loadCandidates(col: Collection, timing: Timing, buckets: Map<number, Bucket>, fsrs: boolean, ahead: number) {
  const seen = new Set<number>();
  for (const r of col.db
    .query<{ did: number; nid: number; type: number; lastIvl: number }, number[]>(
      `
    SELECT c.did,c.nid,r.type,r.lastIvl FROM revlog r JOIN cards c ON c.id=r.cid
    WHERE r.id >= ? AND r.id < ? AND r.ease BETWEEN 1 AND 4`,
    )
    .all((timing.nextDayAt - 86400) * 1000, timing.nextDayAt * 1000)) {
    seen.add(r.nid);
    const b = buckets.get(r.did);
    if (!b) continue;
    if (r.type === 0 && !r.lastIvl) b.doneNew++;
    else if (r.type === 1 || r.type === 3 || ((r.type === 0 || r.type === 2) && r.lastIvl > 0)) b.doneReview++;
  }
  for (const { did, n } of col.db.query<{ did: number; n: number }, []>("SELECT did,count(*) n FROM cards GROUP BY did").all()) {
    const b = buckets.get(did);
    if (b) b.row.totalCards = n;
  }
  const query = col.db.query<Candidate, number[]>(`SELECT id,did,nid,due,ord,queue,mod,type,${fsrs ? "data" : "'' data"}
    FROM cards WHERE odid=0 AND (queue=0 OR (queue=1 AND due<?) OR (queue IN (2,3) AND due<=?)
      OR (queue IN (-2,-3) AND mod<?))`);
  for (const card of query.all(timing.nextDayAt, timing.daysElapsed, timing.nextDayAt - 86400)) {
    const b = buckets.get(card.did);
    if (!b?.options) continue;
    card.queue = activeQueue(card, timing);
    const q = card.queue;
    if ((q >= 2 && card.due > timing.daysElapsed) || (q === 1 && card.due >= timing.nextDayAt)) continue;
    if (seen.has(card.nid) && bury(q, b.options)) continue;
    if (fsrs && card.type && !memoryOf(parseCardData(card.data))) {
      b.skipped++;
      continue;
    }
    if (q === 1 && card.due > ahead) b.later = Math.min(b.later, card.due);
    else (q === 1 ? b.learning : q === 3 ? b.interday : q === 2 ? b.reviews : b.fresh).push(card);
  }
}
