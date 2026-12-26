// The Anki link, shared by the web routes (/api/anki/*) and the agent API, so
// both always behave the same. See sync.ts for what touches the sync server.
import {
  ANKI_REVIEW_ACTIONS,
  ANKIWEB_SYNC_URL,
  bindAnkiReviewKey,
  DEFAULT_ANKI_REVIEW_KEYS,
  MAX_REVIEW_KEY_LENGTH,
  UNBINDABLE_REVIEW_KEYS,
  type AnkiReviewAction,
  type AnkiStatus as SharedAnkiStatus,
  type AnkiStudyQueue,
  type Stats,
  type StatsAnki,
  type StatsCombined,
} from "@halolesson/shared";
import { existsSync } from "node:fs";
import { Collection } from "./collection";
import { normaliseEndpoint, SyncClient } from "./protocol";
import { prepareWrites, createDeck } from "./deckWrites";
import { changeCards } from "./cardActions";
import { undo, clearUndo } from "./undo";
import { listNotetypes, writeNotes, type Input } from "./notes";
import { findNotes, notesInfo } from "./search";
import { answer, deckCounts, findDeck, studyQueue } from "./review";
import { ankiStats, combineStats } from "./stats";
import {
  notifyAnki,
  unsyncedCount,
  deleteAccount,
  getAccount,
  getReviewKeys,
  mirrorPath,
  saveAccount,
  saveReviewKeys,
  sweepOrphans,
  type AccountRow,
} from "./store";
import { changeCount, pendingChanges, getFetcher, isBusy, mirrorBytes, pendingReviews, startDownload, startSync, waitForJob } from "./sync";

export { sweepOrphans, waitForJob };
export { forgetMirror } from "./sync";
export { mediaResponse } from "./media";

type AnkiStatus = SharedAnkiStatus & { unsyncedNotes?: number };

export class AnkiWriteError extends Error {
  constructor(readonly code: "BUSY" | "ANKI_CONFLICT", message: string) {
    super(message);
  }
}

const MAX_FIELD = 200;

function text(value: unknown, name: string, max = MAX_FIELD) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required`);
  if (value.length > max) throw new Error(`${name} is too long`);
  return value;
}

export function checkTzOffset(value: unknown): number {
  const offset = value === undefined || value === null || value === "" ? 0 : Number(value);
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) throw new Error("tzOffset must be whole minutes between -840 and 840");
  return offset;
}

function statusOf(row: AccountRow | null, userId: string): AnkiStatus {
  if (!row) {
    return {
      linked: false,
      username: null,
      endpoint: null,
      ankiWeb: false,
      status: null,
      error: null,
      linkedAt: null,
      syncedAt: null,
      downloadedAt: null,
      ready: false,
      busy: false,
      pendingReviews: 0,
      pendingChanges: 0,
      collectionBytes: 0,
      reviewKeys: getReviewKeys(userId),
    };
  }
  const unsyncedNotes = unsyncedCount(userId);
  const ready = existsSync(mirrorPath(userId));
  return {
    linked: true,
    username: row.username,
    endpoint: row.endpoint,
    ankiWeb: row.endpoint === ANKIWEB_SYNC_URL,
    status: row.status as AnkiStatus["status"],
    error: row.error ?? (unsyncedNotes ? unsyncedNotes + " new notes could not be restored and are saved in the unsynced JSON file" : null),
    unsyncedNotes,
    pendingChanges: pendingChanges(userId),
    linkedAt: row.linked_at,
    syncedAt: row.synced_at,
    downloadedAt: row.downloaded_at,
    ready,
    busy: isBusy(userId),
    pendingReviews: ready ? pendingReviews(userId) : 0,
    collectionBytes: mirrorBytes(userId),
    reviewKeys: getReviewKeys(userId),
  };
}

export function ankiStatus(userId: string): AnkiStatus {
  return statusOf(getAccount(userId), userId);
}

export function ankiLinked(userId: string) {
  return getAccount(userId) !== null;
}

function requireAccount(userId: string) {
  const row = getAccount(userId);
  if (!row) throw new Error("No Anki account is linked. Link one in Settings > Anki");
  return row;
}

// Background jobs report their outcome through the account status; the
// rejection is only logged without the reason's details leaking anywhere else.
function background(job: Promise<void>) {
  job.catch(() => {});
}

// Trades the username and password for Anki's sync key (the password is
// never stored), then downloads the collection in the background.
export async function linkAnki(userId: string, input: { endpoint?: unknown; username?: unknown; password?: unknown }): Promise<AnkiStatus> {
  const username = text(input.username, "Username").trim();
  const password = text(input.password, "Password", 1000);
  const endpoint = normaliseEndpoint(typeof input.endpoint === "string" ? input.endpoint : "");
  if (getAccount(userId)) throw new Error("An Anki account is already linked. Unlink it first");
  const client = new SyncClient(endpoint, "", getFetcher(), 20_000);
  const key = await client.login(username, password);
  const meta = await client.meta();
  if (!meta.cont) throw new Error(meta.msg || "The sync server refused this client");
  saveAccount(userId, username, client.endpoint, key);
  background(startDownload(userId, true));
  return ankiStatus(userId);
}

// Forgets the key and the downloaded collection. Nothing changes in Anki.
export function unlinkAnki(userId: string, input: { discardPending?: unknown } = {}) {
  requireAccount(userId);
  if (isBusy(userId)) throw new AnkiWriteError("BUSY", "Anki is syncing. Try again when it finishes");
  const pending = pendingReviews(userId) + pendingChanges(userId) + unsyncedCount(userId);
  if (pending > 0 && input.discardPending !== true) {
    throw new Error(`${pending} pending reviews or changes haven't reached Anki yet. Sync first, or unlink with discardPending to drop them`);
  }
  clearUndo(userId);
  deleteAccount(userId);
  notifyAnki(userId);
  return ankiStatus(userId);
}

// Starts a sync (push pending reviews, then refresh). With wait, resolves
// when it finishes; the outcome is in the returned status either way.
export async function syncAnki(userId: string, input: { wait?: unknown } = {}): Promise<AnkiStatus> {
  requireAccount(userId);
  const job = startSync(userId);
  if (input.wait === true) await job.catch(() => {});
  else background(job);
  return ankiStatus(userId);
}

// Replaces the downloaded collection with Anki's copy. Needed after a
// conflict; discardPending drops web reviews that haven't reached Anki.
export async function redownloadAnki(userId: string, input: { discardPending?: unknown; wait?: unknown } = {}): Promise<AnkiStatus> {
  requireAccount(userId);
  if (isBusy(userId)) throw new AnkiWriteError("BUSY", "Anki is syncing. Try again when it finishes");
  const job = startDownload(userId, input.discardPending === true);
  if (input.wait === true) await job.catch(() => {});
  else background(job);
  return ankiStatus(userId);
}

// Changes the account's study shortcuts: { action, key } rebinds one (the action
// that held the key swaps to the old one), { reset: true } restores Anki's.
export function updateReviewKeys(userId: string, input: { action?: unknown; key?: unknown; reset?: unknown }): AnkiStatus {
  if (input.reset === true) {
    saveReviewKeys(userId, { ...DEFAULT_ANKI_REVIEW_KEYS });
    return ankiStatus(userId);
  }
  const action = ANKI_REVIEW_ACTIONS.find((name) => name === input.action);
  if (!action) throw new Error(`action must be one of ${ANKI_REVIEW_ACTIONS.join(", ")}`);
  const key = input.key;
  if (typeof key !== "string" || !key || key.length > MAX_REVIEW_KEY_LENGTH) {
    throw new Error('key must be a key name like "g", "Enter" or "ArrowLeft" (" " is the space bar)');
  }
  if (UNBINDABLE_REVIEW_KEYS.includes(key)) throw new Error(`${key} can't be used as a review key`);
  saveReviewKeys(userId, bindAnkiReviewKey(getReviewKeys(userId), action as AnkiReviewAction, key));
  return ankiStatus(userId);
}

function openMirror<T>(userId: string, write: boolean, run: (col: Collection) => T): T {
  const row = requireAccount(userId);
  if (write && isBusy(userId)) throw new AnkiWriteError("BUSY", "Anki is syncing. Try again in a moment");
  if (!existsSync(mirrorPath(userId))) {
    throw new Error(row.status === "downloading" || isBusy(userId) ? "Your Anki collection is still downloading" : "Your Anki collection isn't downloaded. Sync to download it");
  }
  if (write) {
    if (row.status === "conflict" || row.status === "needs_download")
      throw new AnkiWriteError("ANKI_CONFLICT", row.error ?? "Download your Anki collection again before studying");
  }
  const col = new Collection(mirrorPath(userId), !write);
  try {
    if (write) prepareWrites(col);
    return run(col);
  } finally {
    col.close();
  }
}

function timingFor(col: Collection, tzOffset: number, nowMs = Date.now()) {
  return col.timing(Math.floor(nowMs / 1000), tzOffset);
}

export function ankiDecks(userId: string, input: { tzOffset?: unknown } = {}) {
  const tzOffset = checkTzOffset(input.tzOffset);
  return openMirror(userId, false, (col) => deckCounts(col, timingFor(col, tzOffset)));
}

function deckId(value: unknown) {
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new Error("deckId must be an Anki deck id");
  return id;
}

export function ankiNextCard(userId: string, input: { deckId?: unknown; tzOffset?: unknown }): AnkiStudyQueue {
  return openMirror(userId, false, (col) => studyQueue(col, deckId(input.deckId), timingFor(col, checkTzOffset(input.tzOffset))));
}

export function undoAnki(userId: string, input: Input) {
  const id = deckId(input.deckId),
    tz = checkTzOffset(input.tzOffset);
  const next = openMirror(userId, true, (col) => {
    const timing = timingFor(col, tz);
    findDeck(col, id);
    return col.db.transaction(() => {
      undo(col);
      return studyQueue(col, id, timing);
    })();
  });
  notifyAnki(userId);
  return { next };
}

export type AnkiOp =
  | "list_notetypes"
  | "find_notes"
  | "notes_info"
  | "add_note"
  | "add_notes"
  | "update_notes"
  | "update_tags"
  | "move_cards"
  | "card_action"
  | "create_deck";
export function authorAnki(userId: string, op: AnkiOp, input: Input, web = false) {
  if (op === "list_notetypes") return openMirror(userId, false, listNotetypes);
  if (op === "find_notes") return openMirror(userId, false, (col) => findNotes(col, input));
  if (op === "notes_info") return openMirror(userId, false, (col) => notesInfo(col, input));
  const result = openMirror(userId, true, (col) => {
    if (op === "create_deck") return createDeck(col, input);
    const result = op === "move_cards" || op === "card_action" ? changeCards(col, input, op === "move_cards", web) : writeNotes(col, op, input);
    if (result.failed === 1 && result.results.length === 1 && result.results[0].reason?.startsWith("ANKI_CONFLICT"))
      throw new AnkiWriteError("ANKI_CONFLICT", result.results[0].reason);
    return { ...result, pendingChanges: changeCount(col) };
  });
  if (
    (input.dryRun !== true || op === "create_deck" || op === "move_cards" || op === "card_action") &&
    (result.created || ("updated" in result && result.updated))
  )
    notifyAnki(userId);
  return result;
}

// Records one answer in the downloaded collection; the next sync sends it to Anki.
export function answerAnkiCard(
  userId: string,
  input: { deckId?: unknown; cardId?: unknown; rating?: unknown; reps?: unknown; takenMs?: unknown; tzOffset?: unknown },
) {
  const tzOffset = checkTzOffset(input.tzOffset);
  const cardId = Number(input.cardId);
  const rating = Number(input.rating);
  const reps = Number(input.reps);
  if (!Number.isSafeInteger(cardId)) throw new Error("cardId must be an Anki card id");
  if (![1, 2, 3, 4].includes(rating)) throw new Error("Rating must be 1 (again), 2 (hard), 3 (good) or 4 (easy)");
  if (!Number.isInteger(reps) || reps < 0) throw new Error("reps must be the card's reps from the shown card");
  const now = Date.now();
  const id = input.deckId === undefined ? undefined : deckId(input.deckId);
  const result = openMirror(userId, true, (col) => {
    const timing = timingFor(col, tzOffset, now);
    if (id !== undefined) findDeck(col, id);
    const result = answer(col, { cardId, rating: rating as 1 | 2 | 3 | 4, reps, takenMs: Number(input.takenMs) || 0 }, timing, now);
    return { ...result, next: id === undefined ? undefined : studyQueue(col, id, timing) };
  });
  notifyAnki(userId);
  return { ...result, pendingReviews: pendingReviews(userId) };
}

export interface AnkiStatsResult {
  anki: StatsAnki;
  ankiDays: Set<string>;
}

// Anki statistics for the Statistics page, or null when there is nothing to show.
export function ankiStatsFor(userId: string, input: { from: string; to: string; tzOffset: number }): AnkiStatsResult | null {
  const row = getAccount(userId);
  if (!row || !existsSync(mirrorPath(userId))) return null;
  try {
    const col = new Collection(mirrorPath(userId), true);
    try {
      const { activeDays, ...anki } = ankiStats(col, { ...input, username: row.username, syncedAt: row.synced_at, nowMs: Date.now() });
      return { anki, ankiDays: activeDays };
    } finally {
      col.close();
    }
  } catch {
    // A damaged or half-replaced file must not break the Statistics page.
    return null;
  }
}

// Adds Anki statistics and the combined totals to haloLesson's own.
export function withAnkiStats(userId: string, stats: Stats, haloDays: Set<string>, tzOffset: number): Stats {
  const result = ankiStatsFor(userId, { from: stats.from, to: stats.to, tzOffset });
  if (!result) return stats;
  const combined: StatsCombined = combineStats(stats, result.anki, result.ankiDays, haloDays);
  return { ...stats, anki: result.anki, combined };
}

// Kept for the data export: the link itself, never the key.
export function ankiLinkForExport(userId: string) {
  const row = getAccount(userId);
  return row ? { endpoint: row.endpoint, username: row.username, linkedAt: row.linked_at, reviewKeys: getReviewKeys(userId) } : null;
}
